from __future__ import annotations

import asyncio
import hashlib
import threading
import time
from datetime import UTC, datetime
from typing import Any

import httpx
from pydantic import BaseModel, ValidationError

from backend.db import Database
from backend.models import (
    CurseForgeCategoriesResponse,
    CurseForgeCategory,
    CurseForgeMeta,
    CurseForgeModDetail,
    CurseForgeModFile,
    CurseForgeSearchResponse,
    CurseForgeStoreMod,
    CurseForgeSyncResult,
    CurseForgeTestResult,
)

CURSEFORGE_API_BASE = "https://api.curseforge.com/v1"
INZOI_GAME_ID = 88849
BATCH_SIZE = 50

SOURCE_API = "curseforge_api"
SOURCE_LOCAL = "local_known"
SOURCE_FALLBACK = "fallback"
SOURCE_NOT_FOUND = "not_found"
SOURCE_RESTRICTED = "restricted"


def fallback_url(ugc_id: int) -> str:
    return f"https://www.curseforge.com/projects/{ugc_id}"


def now_timestamp() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def _field(raw: dict, key: str) -> Any:
    value = raw.get(key)
    if value is not None:
        return value
    return raw.get(key[:1].upper() + key[1:])


def _as_dict(value: Any) -> dict:
    return value if isinstance(value, dict) else {}


def _as_list(value: Any) -> list:
    return value if isinstance(value, list) else []


def _as_str(value: Any) -> str:
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return str(value)
    return ""


def _as_optional_str(value: Any) -> str | None:
    text = _as_str(value)
    return text or None


def _as_int(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.strip().lstrip("-").isdigit():
        return int(value.strip())
    return None


def _as_optional_bool(value: Any) -> bool | None:
    if isinstance(value, bool):
        return value
    if isinstance(value, int):
        return bool(value)
    return None


def _file_rank(file: dict) -> tuple[bool, str, int]:
    file_date = _as_str(_field(file, "fileDate"))
    file_id = _as_int(_field(file, "id")) or 0
    return (bool(file_date), file_date, file_id)


def _latest_file(latest_files: list) -> dict:
    files = [entry for entry in latest_files if isinstance(entry, dict)]
    if not files:
        return {}
    return max(files, key=_file_rank)


def _dependency_ids(file: dict) -> list[int]:
    found: list[int] = []
    for dependency in _as_list(_field(file, "dependencies")):
        if not isinstance(dependency, dict):
            continue
        mod_id = _as_int(_field(dependency, "modId"))
        if mod_id is None or mod_id in found:
            continue
        found.append(mod_id)
    return found


def _author_name(raw: dict) -> str:
    authors = [entry for entry in _as_list(_field(raw, "authors")) if isinstance(entry, dict)]
    if authors:
        name = _as_str(_field(authors[0], "name"))
        if name:
            return name
    return _as_str(_field(raw, "author") or _field(raw, "createdByAuthor"))


def parse_cf_mod_payload(raw: dict, fetched_at: str) -> CurseForgeMeta:
    ugc_id = _as_int(_field(raw, "id"))
    if ugc_id is None:
        raise ValueError("CurseForge mod payload has no numeric id")
    name = _as_str(_field(raw, "name"))
    if not name:
        raise ValueError(f"CurseForge mod payload {ugc_id} has no name")
    logo = _as_dict(_field(raw, "logo"))
    links = _as_dict(_field(raw, "links"))
    latest = _latest_file(_as_list(_field(raw, "latestFiles")))
    thumbnail = _as_optional_str(_field(logo, "thumbnailUrl")) or _as_optional_str(_field(logo, "url"))
    return CurseForgeMeta(
        ugc_id=ugc_id,
        name=name,
        author=_author_name(raw),
        thumbnail_url=thumbnail,
        website_url=_as_optional_str(_field(links, "websiteUrl")) or fallback_url(ugc_id),
        latest_file_id=_as_int(_field(latest, "id")),
        latest_file_name=_as_optional_str(_field(latest, "fileName")),
        latest_file_date=_as_optional_str(_field(latest, "fileDate")),
        download_url=_as_optional_str(_field(latest, "downloadUrl")),
        allow_mod_distribution=_as_optional_bool(_field(raw, "allowModDistribution")),
        dependencies=_dependency_ids(latest),
        source=SOURCE_RESTRICTED if _as_optional_bool(_field(raw, "isAvailable")) is False else SOURCE_API,
        fetched_at=fetched_at,
    )


def _placeholder_meta(
    ugc_id: int,
    known_local: dict[int, tuple[str, str]],
    fetched_at: str,
    source: str | None = None,
) -> CurseForgeMeta:
    hit = known_local.get(ugc_id)
    if hit is None:
        return CurseForgeMeta(
            ugc_id=ugc_id,
            name=f"CurseForge Mod #{ugc_id}",
            website_url=fallback_url(ugc_id),
            source=source or SOURCE_FALLBACK,
            fetched_at=fetched_at,
        )
    name, author = hit
    return CurseForgeMeta(
        ugc_id=ugc_id,
        name=str(name),
        author=str(author),
        website_url=fallback_url(ugc_id),
        source=source or SOURCE_LOCAL,
        fetched_at=fetched_at,
    )


def _unique_ids(ugc_ids: list[int]) -> list[int]:
    seen: set[int] = set()
    unique: list[int] = []
    for ugc_id in ugc_ids:
        try:
            value = int(ugc_id)
        except (TypeError, ValueError):
            continue
        if value in seen:
            continue
        seen.add(value)
        unique.append(value)
    return unique


def _describe_error(exc: BaseException) -> str:
    detail = str(exc).strip()
    return f"{type(exc).__name__}: {detail}" if detail else type(exc).__name__



# ---------------------------------------------------------------------------
# Phase 3: 在线商店代理（TTL 内存缓存 + 解析辅助 + 异步代理函数）
# ---------------------------------------------------------------------------

DEFAULT_PROXY_CACHE_TTL = 360.0
DEFAULT_PROXY_CACHE_MAX_ENTRIES = 256
DETAIL_FILES_PAGE_SIZE = 20


def _cache_key_identity(api_key: str) -> str:
    """不同 API Key 使用独立的缓存命名空间（短哈希前缀，避免明文 Key 出现在缓存 key 中）。"""
    return hashlib.sha256((api_key or "").strip().encode("utf-8")).hexdigest()[:12]


def _copy_cached_value(value: Any) -> Any:
    if isinstance(value, BaseModel):
        return value.model_copy(deep=True)
    if isinstance(value, list):
        return [_copy_cached_value(entry) for entry in value]
    if isinstance(value, dict):
        return {key: _copy_cached_value(entry) for key, entry in value.items()}
    return value


class CurseForgeProxyCache:
    """线程安全的 TTL 内存缓存，用于 CurseForge 代理接口降低上游请求频率。

    - 基于 ``time.monotonic()`` 计算过期时间，不受系统时钟调整影响；
    - ``threading.RLock()`` 保证多线程（FastAPI 线程池等）访问安全；
    - ``max_entries`` 超限时淘汰最早过期的条目；
    - ``get`` 返回 Pydantic 模型时执行深拷贝，外部修改不会污染缓存。
    """

    def __init__(
        self,
        ttl_seconds: float = DEFAULT_PROXY_CACHE_TTL,
        max_entries: int = DEFAULT_PROXY_CACHE_MAX_ENTRIES,
    ) -> None:
        self.ttl_seconds = float(ttl_seconds) if ttl_seconds is not None else DEFAULT_PROXY_CACHE_TTL
        self.max_entries = max(1, int(max_entries))
        self._lock = threading.RLock()
        self._entries: dict[str, tuple[float, Any]] = {}

    def _purge_expired_locked(self, now: float) -> None:
        expired = [key for key, (expires_at, _) in self._entries.items() if expires_at <= now]
        for key in expired:
            self._entries.pop(key, None)

    def get(self, key: str) -> Any | None:
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                return None
            expires_at, value = entry
            if expires_at <= time.monotonic():
                self._entries.pop(key, None)
                return None
            return _copy_cached_value(value)

    def set(self, key: str, value: Any, ttl_seconds: float | None = None) -> None:
        ttl = self.ttl_seconds if ttl_seconds is None else float(ttl_seconds)
        if ttl <= 0:
            return
        snapshot = _copy_cached_value(value)
        with self._lock:
            now = time.monotonic()
            self._purge_expired_locked(now)
            self._entries.pop(key, None)
            self._entries[key] = (now + ttl, snapshot)
            while len(self._entries) > self.max_entries:
                oldest_key = min(self._entries, key=lambda item: self._entries[item][0])
                self._entries.pop(oldest_key, None)

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()

    def __len__(self) -> int:
        with self._lock:
            self._purge_expired_locked(time.monotonic())
            return len(self._entries)


_DEFAULT_PROXY_CACHE = CurseForgeProxyCache()


def get_default_proxy_cache() -> CurseForgeProxyCache:
    """进程级共享的代理缓存（供 app.py 注入 / 清空使用）。"""
    return _DEFAULT_PROXY_CACHE


def _resolve_cache(cache: CurseForgeProxyCache | None) -> CurseForgeProxyCache:
    return cache if cache is not None else _DEFAULT_PROXY_CACHE


def _build_cache_key(kind: str, api_key: str, params: dict[str, Any]) -> str:
    parts = [kind, _cache_key_identity(api_key)]
    for name in sorted(params):
        parts.append(f"{name}={params[name]!r}")
    return "|".join(parts)


def _string_list(values: Any) -> list[str]:
    found: list[str] = []
    for value in _as_list(values):
        text = _as_str(value)
        if text and text not in found:
            found.append(text)
    return found


def _screenshot_urls(raw: dict) -> list[str]:
    urls: list[str] = []
    for shot in _as_list(_field(raw, "screenshots")):
        if not isinstance(shot, dict):
            continue
        url = _as_optional_str(_field(shot, "url")) or _as_optional_str(_field(shot, "thumbnailUrl"))
        if url and url not in urls:
            urls.append(url)
    return urls


def _parse_categories(raw_categories: Any) -> tuple[list[str], dict[int, str]]:
    names: list[str] = []
    by_id: dict[int, str] = {}
    for entry in _as_list(raw_categories):
        if not isinstance(entry, dict):
            continue
        name = _as_str(_field(entry, "name"))
        if not name:
            continue
        category_id = _as_int(_field(entry, "id"))
        if category_id is not None:
            by_id[category_id] = name
        if name not in names:
            names.append(name)
    return names, by_id


def parse_cf_category(raw: dict) -> CurseForgeCategory | None:
    if not isinstance(raw, dict):
        return None
    category_id = _as_int(_field(raw, "id"))
    name = _as_str(_field(raw, "name"))
    if category_id is None or not name:
        return None
    try:
        return CurseForgeCategory(
            id=category_id,
            name=name,
            slug=_as_str(_field(raw, "slug")),
            class_id=_as_int(_field(raw, "classId")),
            parent_category_id=_as_int(_field(raw, "parentCategoryId")),
            is_class=bool(_as_optional_bool(_field(raw, "isClass")) or False),
            icon_url=_as_optional_str(_field(raw, "iconUrl")),
        )
    except ValidationError:
        return None


def _latest_file_fields(latest: dict) -> dict[str, Any]:
    if not latest:
        return {
            "latest_file_id": None,
            "latest_file_name": None,
            "latest_file_size": None,
            "latest_file_date": None,
            "download_url": None,
            "game_versions": [],
            "dependencies": [],
        }
    return {
        "latest_file_id": _as_int(_field(latest, "id")),
        "latest_file_name": _as_optional_str(_field(latest, "fileName")),
        "latest_file_size": _as_int(_field(latest, "fileLength")),
        "latest_file_date": _as_optional_str(_field(latest, "fileDate")),
        "download_url": _as_optional_str(_field(latest, "downloadUrl")),
        "game_versions": _string_list(_field(latest, "gameVersions")),
        "dependencies": _dependency_ids(latest),
    }


def parse_cf_store_mod(raw: dict) -> CurseForgeStoreMod:
    if not isinstance(raw, dict):
        raise ValueError("CurseForge store mod payload must be a dict")
    ugc_id = _as_int(_field(raw, "id"))
    if ugc_id is None:
        raise ValueError("CurseForge store mod payload has no numeric id")
    name = _as_str(_field(raw, "name"))
    if not name:
        raise ValueError(f"CurseForge store mod payload {ugc_id} has no name")
    logo = _as_dict(_field(raw, "logo"))
    links = _as_dict(_field(raw, "links"))
    categories, categories_by_id = _parse_categories(_field(raw, "categories"))
    primary_category_id = _as_int(_field(raw, "primaryCategoryId"))
    if primary_category_id is not None and primary_category_id in categories_by_id:
        primary_category = categories_by_id[primary_category_id]
    else:
        primary_category = categories[0] if categories else ""
    thumbnail = _as_optional_str(_field(logo, "thumbnailUrl")) or _as_optional_str(_field(logo, "url"))
    return CurseForgeStoreMod(
        ugc_id=ugc_id,
        name=name,
        slug=_as_str(_field(raw, "slug")),
        summary=_as_str(_field(raw, "summary")),
        author=_author_name(raw),
        thumbnail_url=thumbnail,
        website_url=_as_optional_str(_field(links, "websiteUrl")) or fallback_url(ugc_id),
        download_count=_as_int(_field(raw, "downloadCount")) or 0,
        date_modified=_as_str(_field(raw, "dateModified")),
        date_released=_as_str(_field(raw, "dateReleased")),
        categories=categories,
        primary_category=primary_category,
        allow_mod_distribution=_as_optional_bool(_field(raw, "allowModDistribution")),
        **_latest_file_fields(_latest_file(_as_list(_field(raw, "latestFiles")))),
    )


def parse_cf_mod_file(raw: dict) -> CurseForgeModFile | None:
    if not isinstance(raw, dict):
        return None
    file_id = _as_int(_field(raw, "id"))
    if file_id is None:
        return None
    try:
        return CurseForgeModFile(
            file_id=file_id,
            display_name=_as_str(_field(raw, "displayName")),
            file_name=_as_str(_field(raw, "fileName")),
            file_date=_as_str(_field(raw, "fileDate")),
            file_length=_as_int(_field(raw, "fileLength")) or 0,
            download_url=_as_optional_str(_field(raw, "downloadUrl")),
            game_versions=_string_list(_field(raw, "gameVersions")),
            dependencies=_dependency_ids(raw),
            release_type=_as_int(_field(raw, "releaseType")) or 1,
        )
    except ValidationError:
        return None


def _parse_mod_files(values: Any) -> list[CurseForgeModFile]:
    files: list[CurseForgeModFile] = []
    seen: set[int] = set()
    for entry in _as_list(values):
        parsed = parse_cf_mod_file(entry) if isinstance(entry, dict) else None
        if parsed is None or parsed.file_id in seen:
            continue
        seen.add(parsed.file_id)
        files.append(parsed)
    return files


def _sort_files_by_date(files: list[CurseForgeModFile]) -> list[CurseForgeModFile]:
    # file_date 为 ISO8601 字符串（如 2026-11-29T18:20:34.847Z），可按字符串降序排序；
    # 同日期时以 file_id 降序兜底（较新的上传通常 file_id 更大）。
    return sorted(files, key=lambda item: (item.file_date or "", item.file_id), reverse=True)


def store_mod_to_cf_meta(
    mod: CurseForgeStoreMod,
    file: CurseForgeModFile | None = None,
    fetched_at: str | None = None,
) -> CurseForgeMeta:
    """将商店模型（可指定历史版本 file）转换为可写入 SQLite cf_mods 的 CurseForgeMeta。"""
    if file is not None:
        latest_file_id = file.file_id
        latest_file_name = file.file_name or file.display_name or None
        latest_file_date = file.file_date or None
        download_url = file.download_url
        dependencies = list(file.dependencies)
    else:
        latest_file_id = mod.latest_file_id
        latest_file_name = mod.latest_file_name
        latest_file_date = mod.latest_file_date
        download_url = mod.download_url
        dependencies = list(mod.dependencies)
    return CurseForgeMeta(
        ugc_id=mod.ugc_id,
        name=mod.name,
        author=mod.author,
        thumbnail_url=mod.thumbnail_url,
        website_url=mod.website_url or fallback_url(mod.ugc_id),
        latest_file_id=latest_file_id,
        latest_file_name=latest_file_name,
        latest_file_date=latest_file_date,
        download_url=download_url,
        allow_mod_distribution=mod.allow_mod_distribution,
        dependencies=dependencies,
        source=SOURCE_API,
        fetched_at=fetched_at or now_timestamp(),
    )


def _api_headers(api_key: str) -> dict[str, str]:
    return {"x-api-key": api_key, "Accept": "application/json"}


def _raise_for_status(response: httpx.Response) -> None:
    try:
        response.raise_for_status()
    except httpx.HTTPStatusError as exc:
        status = exc.response.status_code
        raise httpx.HTTPStatusError(
            f"CurseForge 请求失败（HTTP {status}）：{exc.request.url}",
            request=exc.request,
            response=exc.response,
        ) from exc


async def _get_json(
    client: httpx.AsyncClient,
    api_key: str,
    path: str,
    params: dict[str, Any] | None = None,
) -> dict[str, Any]:
    response = await client.get(f"{CURSEFORGE_API_BASE}{path}", headers=_api_headers(api_key), params=params)
    _raise_for_status(response)
    payload = response.json()
    return payload if isinstance(payload, dict) else {}


async def fetch_cf_categories(
    api_key: str,
    *,
    cache: CurseForgeProxyCache | None = None,
    force_refresh: bool = False,
    transport: httpx.AsyncBaseTransport | None = None,
) -> CurseForgeCategoriesResponse:
    key = (api_key or "").strip()
    if not key:
        return CurseForgeCategoriesResponse(
            categories=[],
            api_key_configured=False,
            cached=False,
            error="尚未配置 CurseForge API Key",
        )
    store = _resolve_cache(cache)
    cache_key = _build_cache_key("categories", key, {"gameId": INZOI_GAME_ID})
    if not force_refresh:
        hit = store.get(cache_key)
        if isinstance(hit, CurseForgeCategoriesResponse):
            return hit.model_copy(update={"cached": True}, deep=True)
    try:
        async with httpx.AsyncClient(timeout=20.0, transport=transport) as client:
            payload = await _get_json(client, key, "/categories", {"gameId": INZOI_GAME_ID})
    except Exception as exc:  # noqa: BLE001 - 代理层需把上游错误转为响应体，且不写入缓存
        return CurseForgeCategoriesResponse(
            categories=[],
            api_key_configured=True,
            cached=False,
            error=_describe_error(exc),
        )
    categories: list[CurseForgeCategory] = []
    for entry in _as_list(payload.get("data")):
        parsed = parse_cf_category(entry) if isinstance(entry, dict) else None
        if parsed is not None:
            categories.append(parsed)
    result = CurseForgeCategoriesResponse(
        categories=categories,
        api_key_configured=True,
        cached=False,
        error=None,
    )
    store.set(cache_key, result)
    return result


async def search_cf_mods(
    api_key: str,
    *,
    search_filter: str = "",
    category_id: int | None = None,
    class_id: int | None = None,
    sort_field: int = 2,
    sort_order: str = "desc",
    index: int = 0,
    page_size: int = 24,
    cache: CurseForgeProxyCache | None = None,
    force_refresh: bool = False,
    transport: httpx.AsyncBaseTransport | None = None,
) -> CurseForgeSearchResponse:
    try:
        normalized_page_size = max(1, min(50, int(page_size)))
    except (TypeError, ValueError):
        normalized_page_size = 24
    try:
        normalized_index = max(0, int(index))
    except (TypeError, ValueError):
        normalized_index = 0
    try:
        normalized_sort_field = int(sort_field)
    except (TypeError, ValueError):
        normalized_sort_field = 2
    normalized_sort_order = "asc" if str(sort_order).lower() == "asc" else "desc"
    keyword = (search_filter or "").strip()
    normalized_category_id = _as_int(category_id)
    normalized_class_id = _as_int(class_id)

    params: dict[str, Any] = {
        "gameId": INZOI_GAME_ID,
        "sortField": normalized_sort_field,
        "sortOrder": normalized_sort_order,
        "index": normalized_index,
        "pageSize": normalized_page_size,
    }
    if keyword:
        params["searchFilter"] = keyword
    if normalized_category_id is not None:
        params["categoryId"] = normalized_category_id
    if normalized_class_id is not None:
        params["classId"] = normalized_class_id

    key = (api_key or "").strip()
    if not key:
        return CurseForgeSearchResponse(
            items=[],
            index=normalized_index,
            page_size=normalized_page_size,
            result_count=0,
            total_count=0,
            api_key_configured=False,
            cached=False,
            error="尚未配置 CurseForge API Key",
        )
    store = _resolve_cache(cache)
    cache_key = _build_cache_key("search", key, params)
    if not force_refresh:
        hit = store.get(cache_key)
        if isinstance(hit, CurseForgeSearchResponse):
            return hit.model_copy(update={"cached": True}, deep=True)
    try:
        async with httpx.AsyncClient(timeout=20.0, transport=transport) as client:
            payload = await _get_json(client, key, "/mods/search", params)
    except Exception as exc:  # noqa: BLE001
        return CurseForgeSearchResponse(
            items=[],
            index=normalized_index,
            page_size=normalized_page_size,
            result_count=0,
            total_count=0,
            api_key_configured=True,
            cached=False,
            error=_describe_error(exc),
        )

    items: list[CurseForgeStoreMod] = []
    for entry in _as_list(payload.get("data")):
        if not isinstance(entry, dict):
            continue
        try:
            items.append(parse_cf_store_mod(entry))
        except (ValueError, ValidationError):
            continue
    pagination = _as_dict(payload.get("pagination"))
    pagination_index = _as_int(pagination.get("index"))
    result_count = _as_int(pagination.get("resultCount"))
    total_count = _as_int(pagination.get("totalCount"))
    result = CurseForgeSearchResponse(
        items=items,
        index=pagination_index if pagination_index is not None else normalized_index,
        page_size=_as_int(pagination.get("pageSize")) or normalized_page_size,
        result_count=result_count if result_count is not None else len(items),
        total_count=total_count if total_count is not None else len(items),
        api_key_configured=True,
        cached=False,
        error=None,
    )
    store.set(cache_key, result)
    return result


async def fetch_cf_mod_detail(
    api_key: str,
    mod_id: int,
    *,
    cache: CurseForgeProxyCache | None = None,
    force_refresh: bool = False,
    transport: httpx.AsyncBaseTransport | None = None,
) -> CurseForgeModDetail:
    key = (api_key or "").strip()
    if not key:
        raise ValueError("尚未配置 CurseForge API Key")
    normalized_mod_id = _as_int(mod_id)
    if normalized_mod_id is None:
        raise ValueError(f"无效的 CurseForge Mod ID：{mod_id!r}")
    store = _resolve_cache(cache)
    cache_key = _build_cache_key("mod_detail", key, {"modId": normalized_mod_id})
    if not force_refresh:
        hit = store.get(cache_key)
        if isinstance(hit, CurseForgeModDetail):
            return hit.model_copy(update={"cached": True}, deep=True)

    async with httpx.AsyncClient(timeout=20.0, transport=transport) as client:
        raw_mod, raw_files, raw_description = await asyncio.gather(
            _get_json(client, key, f"/mods/{normalized_mod_id}"),
            _get_json(
                client,
                key,
                f"/mods/{normalized_mod_id}/files",
                {"pageSize": DETAIL_FILES_PAGE_SIZE},
            ),
            _get_json(client, key, f"/mods/{normalized_mod_id}/description"),
            return_exceptions=True,
        )

    if isinstance(raw_mod, BaseException):
        if isinstance(raw_mod, httpx.HTTPStatusError) and raw_mod.response.status_code == 404:
            raise FileNotFoundError(f"CurseForge 未找到 Mod {normalized_mod_id}") from raw_mod
        raise raw_mod

    data = raw_mod.get("data")
    if not isinstance(data, dict):
        raise ValueError(f"CurseForge Mod {normalized_mod_id} 返回数据格式异常")
    mod = parse_cf_store_mod(data)

    files: list[CurseForgeModFile] = []
    if not isinstance(raw_files, BaseException):
        files = _parse_mod_files(raw_files.get("data"))
    if not files:
        files = _parse_mod_files(_as_list(_field(data, "latestFiles")))
    files = _sort_files_by_date(files)

    description_html = ""
    if not isinstance(raw_description, BaseException):
        description_html = _as_str(raw_description.get("data"))

    result = CurseForgeModDetail(
        mod=mod,
        description_html=description_html,
        files=files,
        screenshots=_screenshot_urls(data),
        cached=False,
        error=None,
    )
    store.set(cache_key, result)
    return result


async def test_cf_connection(
    api_key: str,
    *,
    transport: httpx.AsyncBaseTransport | None = None,
) -> CurseForgeTestResult:
    if not (api_key or "").strip():
        return CurseForgeTestResult(
            ok=False,
            api_key_configured=False,
            categories_count=0,
            message="尚未配置 CurseForge API Key",
        )
    res = await fetch_cf_categories(api_key, force_refresh=True, transport=transport)
    if res.error:
        return CurseForgeTestResult(
            ok=False,
            api_key_configured=True,
            categories_count=len(res.categories),
            message=res.error or "连接失败",
        )
    return CurseForgeTestResult(
        ok=True,
        api_key_configured=True,
        categories_count=len(res.categories),
        message=f"连接成功，已获取 {len(res.categories)} 个 inZOI 分类",
    )


def _parse_mods(payload: Any, fetched_at: str) -> list[CurseForgeMeta]:
    if not isinstance(payload, dict):
        return []
    parsed: list[CurseForgeMeta] = []
    for entry in _as_list(payload.get("data")):
        if not isinstance(entry, dict):
            continue
        try:
            parsed.append(parse_cf_mod_payload(entry, fetched_at))
        except (ValueError, ValidationError):
            continue
    return parsed


async def _post_mods(
    client: httpx.AsyncClient,
    api_key: str,
    chunk: list[int],
    fetched_at: str,
) -> list[CurseForgeMeta]:
    response = await client.post(
        f"{CURSEFORGE_API_BASE}/mods",
        headers={"x-api-key": api_key, "Accept": "application/json"},
        json={"modIds": chunk},
    )
    response.raise_for_status()
    if response.status_code != 200:
        raise ValueError(f"Unexpected CurseForge batch status {response.status_code}")
    return _parse_mods(response.json(), fetched_at)


async def _verify_missing_mod(
    client: httpx.AsyncClient,
    semaphore: asyncio.Semaphore,
    api_key: str,
    ugc_id: int,
    known: dict[int, tuple[str, str]],
    fetched_at: str,
) -> CurseForgeMeta:
    async with semaphore:
        response = await client.get(
            f"{CURSEFORGE_API_BASE}/mods/{ugc_id}",
            headers={"x-api-key": api_key, "Accept": "application/json"},
        )
    if response.status_code in (404, 403):
        return _placeholder_meta(ugc_id, known, fetched_at, source=SOURCE_NOT_FOUND)
    response.raise_for_status()
    data = _as_dict(response.json()).get("data")
    if response.status_code != 200 or not isinstance(data, dict):
        raise ValueError(f"Invalid CurseForge response for mod {ugc_id}")
    meta = parse_cf_mod_payload(data, fetched_at)
    if meta.ugc_id != ugc_id:
        raise ValueError(f"CurseForge returned a different mod for {ugc_id}")
    return meta


async def sync_curseforge_metadata(
    db: Database,
    ugc_ids: list[int],
    api_key: str,
    known_local: dict[int, tuple[str, str]] | None = None,
    force_refresh: bool = False,
    transport: httpx.AsyncBaseTransport | None = None,
) -> CurseForgeSyncResult:
    known = known_local or {}
    fetched_at = now_timestamp()
    requested = _unique_ids(ugc_ids)
    cached = db.get_cf_mods(requested) if requested else {}
    if force_refresh:
        targets = list(requested)
    else:
        targets = [
            ugc_id
            for ugc_id in requested
            if ugc_id not in cached
            or cached[ugc_id].source not in (SOURCE_API, SOURCE_NOT_FOUND, SOURCE_RESTRICTED)
        ]

    key = api_key.strip() if api_key else ""
    if not key:
        db.upsert_cf_mods([_placeholder_meta(ugc_id, known, fetched_at) for ugc_id in targets])
        return CurseForgeSyncResult(
            requested=len(requested),
            fetched_from_api=0,
            used_fallback=len(targets),
            api_key_configured=False,
        )
    if not targets:
        return CurseForgeSyncResult(
            requested=len(requested),
            fetched_from_api=0,
            used_fallback=0,
            api_key_configured=True,
        )

    chunks = [targets[index : index + BATCH_SIZE] for index in range(0, len(targets), BATCH_SIZE)]
    fetched: dict[int, CurseForgeMeta] = {}
    failed_ids: list[int] = []
    candidate_missing_ids: list[int] = []
    errors: list[str] = []
    try:
        async with httpx.AsyncClient(timeout=20.0, transport=transport) as client:
            responses = await asyncio.gather(
                *(_post_mods(client, key, chunk, fetched_at) for chunk in chunks),
                return_exceptions=True,
            )
            for chunk, response in zip(chunks, responses):
                if isinstance(response, BaseException):
                    errors.append(_describe_error(response))
                    failed_ids.extend(chunk)
                    continue
                returned = {meta.ugc_id: meta for meta in response}
                for ugc_id in chunk:
                    if ugc_id in returned:
                        fetched[ugc_id] = returned[ugc_id]
                    else:
                        candidate_missing_ids.append(ugc_id)

            semaphore = asyncio.Semaphore(8)
            verification = await asyncio.gather(
                *(
                    _verify_missing_mod(client, semaphore, key, ugc_id, known, fetched_at)
                    for ugc_id in candidate_missing_ids
                ),
                return_exceptions=True,
            )
            for ugc_id, result in zip(candidate_missing_ids, verification):
                if isinstance(result, BaseException):
                    errors.append(_describe_error(result))
                    failed_ids.append(ugc_id)
                else:
                    fetched[ugc_id] = result
    except (httpx.HTTPError, httpx.InvalidURL) as exc:
        errors.append(_describe_error(exc))
        failed_ids = [ugc_id for ugc_id in targets if ugc_id not in fetched]

    db.upsert_cf_mods([
        *fetched.values(),
        *(_placeholder_meta(ugc_id, known, fetched_at, source=SOURCE_FALLBACK) for ugc_id in failed_ids),
    ])
    not_found_count = sum(meta.source == SOURCE_NOT_FOUND for meta in fetched.values())
    return CurseForgeSyncResult(
        requested=len(requested),
        fetched_from_api=len(fetched) - not_found_count,
        used_fallback=len(failed_ids) + not_found_count,
        api_key_configured=True,
        error="; ".join(dict.fromkeys(errors)) or None,
    )
