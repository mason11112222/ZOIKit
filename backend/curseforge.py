from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from typing import Any

import httpx
from pydantic import ValidationError

from backend.db import Database
from backend.models import CurseForgeMeta, CurseForgeSyncResult

CURSEFORGE_API_BASE = "https://api.curseforge.com/v1"
INZOI_GAME_ID = 88849
BATCH_SIZE = 50

SOURCE_API = "curseforge_api"
SOURCE_LOCAL = "local_known"
SOURCE_FALLBACK = "fallback"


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
        source=SOURCE_API,
        fetched_at=fetched_at,
    )


def _placeholder_meta(
    ugc_id: int,
    known_local: dict[int, tuple[str, str]],
    fetched_at: str,
) -> CurseForgeMeta:
    hit = known_local.get(ugc_id)
    if hit is None:
        return CurseForgeMeta(
            ugc_id=ugc_id,
            name=f"CurseForge Project {ugc_id}",
            website_url=fallback_url(ugc_id),
            source=SOURCE_FALLBACK,
            fetched_at=fetched_at,
        )
    name, author = hit
    return CurseForgeMeta(
        ugc_id=ugc_id,
        name=str(name),
        author=str(author),
        website_url=fallback_url(ugc_id),
        source=SOURCE_LOCAL,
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
    return _parse_mods(response.json(), fetched_at)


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
            if not (ugc_id in cached and cached[ugc_id].source == SOURCE_API)
        ]

    def write_placeholders(missing: list[int]) -> int:
        if not missing:
            return 0
        db.upsert_cf_mods([_placeholder_meta(ugc_id, known, fetched_at) for ugc_id in missing])
        return len(missing)

    key = api_key.strip() if api_key else ""
    if not key:
        return CurseForgeSyncResult(
            requested=len(requested),
            fetched_from_api=0,
            used_fallback=write_placeholders(targets),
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
    try:
        async with httpx.AsyncClient(timeout=20.0, transport=transport) as client:
            responses: list[Any] = list(
                await asyncio.gather(
                    *(_post_mods(client, key, chunk, fetched_at) for chunk in chunks),
                    return_exceptions=True,
                )
            )
    except (httpx.HTTPError, httpx.InvalidURL) as exc:
        responses = [exc] * len(chunks)

    fetched: dict[int, CurseForgeMeta] = {}
    errors: list[str] = []
    for response in responses:
        if isinstance(response, BaseException):
            errors.append(_describe_error(response))
            continue
        for meta in response:
            fetched[meta.ugc_id] = meta

    if fetched:
        db.upsert_cf_mods(list(fetched.values()))
    unresolved = [ugc_id for ugc_id in targets if ugc_id not in fetched]
    return CurseForgeSyncResult(
        requested=len(requested),
        fetched_from_api=len(fetched),
        used_fallback=write_placeholders(unresolved),
        api_key_configured=True,
        error="; ".join(dict.fromkeys(errors)) or None,
    )
