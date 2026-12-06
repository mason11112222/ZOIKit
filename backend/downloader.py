from __future__ import annotations

import threading
import uuid
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from urllib.parse import quote, unquote, urlsplit, urlunsplit

import httpx

from backend.db import Database
from backend.models import (
    AppSettings,
    CurseForgeMeta,
    DownloadBatchStatus,
    DownloadItemStatus,
    DownloadStatusResponse,
    DownloadTaskState,
    ModPresence,
    ModRecord,
    ScanSnapshot,
)
from backend.vault import VaultManager

CURSEFORGE_API_BASE = "https://api.curseforge.com/v1"
CF_CDN_PRIMARY_HOST = "edge.forgecdn.net"
CF_CDN_FALLBACK_HOST = "mediafilez.forgecdn.net"
CF_CDN_NON_RETRYABLE_STATUSES = (401, 403)
DISTRIBUTION_BLOCKED_MESSAGE = "作者禁止第三方直链下载，请在 CurseForge 页面手动下载"
NO_URL_MESSAGE = "无可用直链下载地址，请先同步 CurseForge 元数据或手动下载"
UNSUPPORTED_FORMAT_MESSAGE = "下载文件不是受支持的 .zip/.pak 格式"
TOO_LARGE_MESSAGE = "下载文件超过 512 MB 上限"
MIN_CONCURRENCY = 1
MAX_CONCURRENCY = 8
MAX_DOWNLOAD_BYTES = 512 * 1024 * 1024
DOWNLOAD_CHUNK_BYTES = 64 * 1024
API_TIMEOUT_SECONDS = 30.0
DOWNLOAD_TIMEOUT_SECONDS = 60.0
SHUTDOWN_JOIN_SECONDS = 2.0
SUPPORTED_SUFFIXES = (".zip", ".pak")
ZIP_MAGIC = b"PK\x03\x04"
DOWNLOADABLE_PRESENCES = (ModPresence.missing, ModPresence.vault_only)


def _now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def _clamp_concurrency(concurrency: int) -> int:
    try:
        value = int(concurrency)
    except (TypeError, ValueError):
        value = 4
    return max(MIN_CONCURRENCY, min(MAX_CONCURRENCY, value))


def _clean_url(url: str | None) -> str:
    return url.strip() if isinstance(url, str) else ""


def _valid_name(name: str | None) -> str:
    if not name:
        return ""
    candidate = name.strip().replace("\\", "/").rsplit("/", 1)[-1].strip()
    if not candidate or candidate in (".", ".."):
        return ""
    if candidate.lower().endswith(SUPPORTED_SUFFIXES):
        return candidate
    return ""


def _basename_from_url(url: str) -> str:
    try:
        path = urlsplit(url).path
    except ValueError:
        return ""
    return unquote(path.rsplit("/", 1)[-1]) if path else ""


def _is_cf_cdn_url(url: str) -> bool:
    try:
        host = (urlsplit(url).hostname or "").strip().lower()
    except ValueError:
        return False
    return host == "forgecdn.net" or host.endswith(".forgecdn.net")


def _build_cf_cdn_url(
    file_id: int | None,
    file_name: str | None,
    host: str = CF_CDN_PRIMARY_HOST,
) -> str:
    if file_id is None or file_id <= 0 or not file_name:
        return ""
    cleaned = file_name.strip().replace("\\", "/").rsplit("/", 1)[-1].strip()
    if not cleaned or cleaned in (".", ".."):
        return ""
    high = file_id // 1000
    low = file_id % 1000
    encoded = quote(cleaned, safe="._-")
    return f"https://{host}/files/{high}/{low}/{encoded}"


def _fallback_cdn_url(url: str) -> str:
    try:
        parsed = urlsplit(url)
    except ValueError:
        return ""
    host = (parsed.hostname or "").strip().lower()
    if host != CF_CDN_PRIMARY_HOST:
        return ""
    netloc = CF_CDN_FALLBACK_HOST
    if parsed.port is not None:
        netloc = f"{netloc}:{parsed.port}"
    return urlunsplit((parsed.scheme or "https", netloc, parsed.path, parsed.query, parsed.fragment))


def _content_length(response: httpx.Response) -> int | None:
    raw = response.headers.get("content-length")
    if raw is None:
        return None
    try:
        value = int(raw.strip())
    except (TypeError, ValueError):
        return None
    return value if value >= 0 else None


class DownloadManager:
    def __init__(
        self,
        get_vault: Callable[[], VaultManager],
        get_settings: Callable[[], AppSettings],
        db: Database,
        on_ingested: Callable[[], None] | None = None,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._get_vault = get_vault
        self._get_settings = get_settings
        self.db = db
        self._on_ingested = on_ingested
        self._transport = transport
        self._lock = threading.RLock()
        self._items_lock = threading.RLock()
        self._current_batch: DownloadBatchStatus | None = None
        self._executor: ThreadPoolExecutor | None = None
        self._active_thread: threading.Thread | None = None

    def get_status(self) -> DownloadStatusResponse:
        with self._lock:
            batch = self._current_batch
            return DownloadStatusResponse(
                running=bool(batch and batch.running),
                batch=batch.model_copy(deep=True) if batch else None,
            )

    def is_running(self) -> bool:
        with self._lock:
            batch = self._current_batch
            return bool(batch and batch.running)

    def start_batch(
        self,
        snapshot: ScanSnapshot,
        mod_ids: list[int] | None = None,
        concurrency: int = 4,
        file_overrides: dict[int, tuple[int | None, str | None, str | None]] | None = None,
    ) -> DownloadBatchStatus:
        workers = _clamp_concurrency(concurrency)
        overrides = self._normalize_overrides(file_overrides)
        with self._lock:
            if self._current_batch is not None and self._current_batch.running:
                raise RuntimeError("已有正在进行的下载任务，请等待完成后重试")
            targets = self._select_targets(snapshot, mod_ids, overrides)
            target_ids = [mod.ugc_id for mod in targets if mod.ugc_id is not None]
            cf_cache = self.db.get_cf_mods(target_ids) if target_ids else {}
            started_at = _now_iso()
            batch = DownloadBatchStatus(
                batch_id=uuid.uuid4().hex[:12],
                running=bool(targets),
                total=len(targets),
                completed=0,
                failed=0,
                skipped=0,
                started_at=started_at,
                finished_at=None if targets else started_at,
                items=[
                    DownloadItemStatus(
                        ugc_id=ugc_id,
                        name=self._display_name(mod, cf_cache.get(ugc_id)),
                        status=DownloadTaskState.queued,
                    )
                    for mod in targets
                    if (ugc_id := mod.ugc_id) is not None
                ],
            )
            self._current_batch = batch
            self._executor = None
            self._active_thread = None
            if not targets:
                return batch.model_copy(deep=True)
            worker = threading.Thread(
                target=self._run_batch,
                args=(batch.batch_id, targets, cf_cache, workers, overrides),
                name=f"download-batch-{batch.batch_id}",
                daemon=True,
            )
            self._active_thread = worker
            worker.start()
            return batch.model_copy(deep=True)

    def wait(self, timeout: float | None = None) -> None:
        with self._lock:
            worker = self._active_thread
        if worker is None or not worker.is_alive() or worker is threading.current_thread():
            return
        if timeout is None:
            worker.join()
        else:
            worker.join(timeout)

    def shutdown(self) -> None:
        self.wait(SHUTDOWN_JOIN_SECONDS)

    @staticmethod
    def _display_name(mod: ModRecord, cf_meta: CurseForgeMeta | None) -> str:
        if cf_meta is not None and cf_meta.name:
            return cf_meta.name
        return mod.name or f"CurseForge Mod #{mod.ugc_id}"

    @staticmethod
    def _normalize_overrides(
        file_overrides: dict[int, tuple[int | None, str | None, str | None]] | None,
    ) -> dict[int, tuple[int | None, str | None, str | None]]:
        result: dict[int, tuple[int | None, str | None, str | None]] = {}
        if not file_overrides:
            return result
        for raw_id, spec in file_overrides.items():
            try:
                ugc_id = int(raw_id)
            except (TypeError, ValueError):
                continue
            if not isinstance(spec, (tuple, list)) or len(spec) != 3:
                continue
            file_id, file_name, download_url = spec
            try:
                override_file_id = None if file_id is None else int(file_id)
            except (TypeError, ValueError):
                override_file_id = None
            override_name = file_name.strip() if isinstance(file_name, str) and file_name.strip() else None
            override_url = download_url.strip() if isinstance(download_url, str) and download_url.strip() else None
            result[ugc_id] = (override_file_id, override_name, override_url)
        return result

    def _shop_target(
        self,
        ugc_id: int,
        overrides: dict[int, tuple[int | None, str | None, str | None]] | None,
    ) -> ModRecord | None:
        meta = self.db.get_cf_mods([ugc_id]).get(ugc_id)
        if meta is not None:
            return ModRecord(
                key=f"cf:{ugc_id}",
                ugc_id=ugc_id,
                name=meta.name,
                presence=ModPresence.missing,
                allow_mod_distribution=meta.allow_mod_distribution,
                download_url=meta.download_url,
                latest_file_name=meta.latest_file_name,
            )
        override = (overrides or {}).get(ugc_id)
        if override is not None:
            return ModRecord(
                key=f"cf:{ugc_id}",
                ugc_id=ugc_id,
                name=f"CurseForge Mod #{ugc_id}",
                presence=ModPresence.missing,
                download_url=override[2],
                latest_file_name=override[1],
            )
        return None

    def _select_targets(
        self,
        snapshot: ScanSnapshot,
        mod_ids: list[int] | None,
        file_overrides: dict[int, tuple[int | None, str | None, str | None]] | None = None,
    ) -> list[ModRecord]:
        by_id = {mod.ugc_id: mod for mod in snapshot.mods if mod.ugc_id is not None}
        if mod_ids is not None:
            targets: list[ModRecord] = []
            seen: set[int] = set()
            for raw_id in mod_ids:
                try:
                    ugc_id = int(raw_id)
                except (TypeError, ValueError):
                    continue
                if ugc_id in seen:
                    continue
                seen.add(ugc_id)
                mod = by_id.get(ugc_id)
                if mod is None:
                    mod = self._shop_target(ugc_id, file_overrides)
                if mod is not None:
                    targets.append(mod)
            return targets
        return [mod for mod in by_id.values() if mod.presence in DOWNLOADABLE_PRESENCES]

    @staticmethod
    def _apply_override(
        mod: ModRecord,
        cf_meta: CurseForgeMeta | None,
        override: tuple[int | None, str | None, str | None] | None,
    ) -> tuple[ModRecord, CurseForgeMeta | None]:
        if override is None:
            return mod, cf_meta
        override_file_id, override_file_name, override_url = override
        if cf_meta is not None:
            cf_meta = cf_meta.model_copy(deep=True)
            if override_file_id is not None:
                cf_meta.latest_file_id = override_file_id
            if override_file_name:
                cf_meta.latest_file_name = override_file_name
            if override_url:
                cf_meta.download_url = override_url
            elif override_file_id is not None:
                cf_meta.download_url = None
                mod = mod.model_copy(update={"download_url": None})
        else:
            mod = mod.model_copy(
                update={
                    "download_url": None if (override_file_id is not None and not override_url) else override_url,
                    "latest_file_name": override_file_name or mod.latest_file_name,
                }
            )
        return mod, cf_meta

    def _run_batch(
        self,
        batch_id: str,
        targets: list[ModRecord],
        cf_cache: dict[int, CurseForgeMeta],
        workers: int,
        file_overrides: dict[int, tuple[int | None, str | None, str | None]] | None = None,
    ) -> None:
        overrides = file_overrides or {}
        executor = ThreadPoolExecutor(max_workers=workers, thread_name_prefix=f"dl-{batch_id}")
        with self._lock:
            if self._current_batch is not None and self._current_batch.batch_id == batch_id:
                self._executor = executor
        try:
            futures = [
                executor.submit(
                    self._download_one,
                    batch_id,
                    mod,
                    cf_cache.get(mod.ugc_id or 0),
                    overrides.get(mod.ugc_id) if mod.ugc_id is not None else None,
                )
                for mod in targets
            ]
            for future in futures:
                try:
                    future.result()
                except BaseException:
                    continue
        finally:
            executor.shutdown(wait=True)
            self._finalize_batch(batch_id)

    def _finalize_batch(self, batch_id: str) -> None:
        with self._lock:
            batch = self._current_batch
            if batch is None or batch.batch_id != batch_id:
                return
            with self._items_lock:
                statuses = [item.status for item in batch.items]
                completed = statuses.count(DownloadTaskState.completed)
                failed = statuses.count(DownloadTaskState.failed)
                skipped = statuses.count(DownloadTaskState.skipped)
                for item in batch.items:
                    if item.status in (
                        DownloadTaskState.queued,
                        DownloadTaskState.downloading,
                        DownloadTaskState.ingesting,
                    ):
                        item.status = DownloadTaskState.failed
                        item.error = item.error or "下载任务被中断"
                        failed += 1
            batch.completed = completed
            batch.failed = failed
            batch.skipped = skipped
            batch.running = False
            batch.finished_at = _now_iso()
            if self._executor is not None:
                try:
                    self._executor.shutdown(wait=False)
                except RuntimeError:
                    pass
                self._executor = None
        if completed:
            self._notify_ingested()

    def _item(self, batch_id: str, ugc_id: int) -> DownloadItemStatus | None:
        batch = self._current_batch
        if batch is None or batch.batch_id != batch_id:
            return None
        for item in batch.items:
            if item.ugc_id == ugc_id:
                return item
        return None

    def _update_item(self, batch_id: str, ugc_id: int, **fields: object) -> None:
        with self._lock, self._items_lock:
            item = self._item(batch_id, ugc_id)
            if item is None:
                return
            for key, value in fields.items():
                setattr(item, key, value)
            batch = self._current_batch
            if batch is None or "status" not in fields:
                return
            statuses = [entry.status for entry in batch.items]
            batch.completed = statuses.count(DownloadTaskState.completed)
            batch.failed = statuses.count(DownloadTaskState.failed)
            batch.skipped = statuses.count(DownloadTaskState.skipped)

    def _finish_item(self, batch_id: str, ugc_id: int, status: DownloadTaskState, error: str | None = None) -> None:
        self._update_item(batch_id, ugc_id, status=status, error=error)

    def _resolve_url(
        self,
        client: httpx.Client,
        mod: ModRecord,
        cf_meta: CurseForgeMeta | None,
        api_key: str,
    ) -> tuple[str, str | None]:
        url = _clean_url(cf_meta.download_url) if cf_meta else ""
        if not url:
            url = _clean_url(mod.download_url)
        if url:
            return url, None
        latest_file_id = cf_meta.latest_file_id if cf_meta else None
        if latest_file_id is None or not api_key:
            return "", None
        endpoint = f"{CURSEFORGE_API_BASE}/mods/{mod.ugc_id}/files/{latest_file_id}/download-url"
        response = client.get(
            endpoint,
            headers={"x-api-key": api_key, "Accept": "application/json"},
        )
        if response.status_code == 403:
            return "", DISTRIBUTION_BLOCKED_MESSAGE
        if response.status_code == 200:
            try:
                payload = response.json()
            except ValueError:
                payload = None
            if isinstance(payload, dict):
                data = payload.get("data")
                if isinstance(data, str) and data.strip():
                    return data.strip(), None
        file_name = (cf_meta.latest_file_name if cf_meta else None) or mod.latest_file_name
        cdn_url = _build_cf_cdn_url(latest_file_id, file_name)
        if cdn_url:
            return cdn_url, None
        return "", None

    @staticmethod
    def _filename_from_disposition(response: httpx.Response) -> str:
        header = response.headers.get("content-disposition")
        if not header:
            return ""
        for part in header.split(";"):
            key, _, value = part.strip().partition("=")
            if key.lower() != "filename":
                continue
            return _valid_name(value.strip().strip("\"'"))
        return ""

    def _stream_download(
        self,
        client: httpx.Client,
        batch_id: str,
        ugc_id: int,
        cf_meta: CurseForgeMeta | None,
        url: str,
        api_key: str = "",
    ) -> tuple[str, bytes]:
        buffer = bytearray()
        header_name = ""
        declared_name = _valid_name(cf_meta.latest_file_name if cf_meta else None)
        url_name = _valid_name(_basename_from_url(url))
        headers: dict[str, str] = {}
        if api_key and _is_cf_cdn_url(url):
            headers["x-api-key"] = api_key
        try:
            with client.stream("GET", url, headers=headers) as response:
                response.raise_for_status()
                header_name = self._filename_from_disposition(response)
                total_bytes = _content_length(response)
                if total_bytes is not None and total_bytes > MAX_DOWNLOAD_BYTES:
                    filename = declared_name or header_name or url_name
                    self._update_item(batch_id, ugc_id, filename=filename, total_bytes=total_bytes)
                    raise ValueError(TOO_LARGE_MESSAGE)
                self._update_item(batch_id, ugc_id, total_bytes=total_bytes, bytes_downloaded=0)
                for chunk in response.iter_bytes(DOWNLOAD_CHUNK_BYTES):
                    if not chunk:
                        continue
                    buffer.extend(chunk)
                    if len(buffer) > MAX_DOWNLOAD_BYTES:
                        raise ValueError(TOO_LARGE_MESSAGE)
                    self._update_item(batch_id, ugc_id, bytes_downloaded=len(buffer))
        except httpx.HTTPError:
            filename = declared_name or header_name or url_name
            self._update_item(batch_id, ugc_id, filename=filename, bytes_downloaded=len(buffer))
            raise
        filename = declared_name or header_name or url_name
        if not filename:
            if bytes(buffer[:4]) != ZIP_MAGIC:
                raise ValueError(UNSUPPORTED_FORMAT_MESSAGE)
            filename = f"{ugc_id}_mod.zip"
        return filename, bytes(buffer)

    def _stream_download_with_fallback(
        self,
        client: httpx.Client,
        batch_id: str,
        ugc_id: int,
        cf_meta: CurseForgeMeta | None,
        url: str,
        api_key: str = "",
    ) -> tuple[str, bytes]:
        try:
            return self._stream_download(client, batch_id, ugc_id, cf_meta, url, api_key=api_key)
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code in CF_CDN_NON_RETRYABLE_STATUSES:
                raise
            fallback = _fallback_cdn_url(url)
            if not fallback:
                raise
            return self._stream_download(client, batch_id, ugc_id, cf_meta, fallback, api_key=api_key)
        except httpx.HTTPError:
            fallback = _fallback_cdn_url(url)
            if not fallback:
                raise
            return self._stream_download(client, batch_id, ugc_id, cf_meta, fallback, api_key=api_key)

    def _download_one(
        self,
        batch_id: str,
        mod: ModRecord,
        cf_meta: CurseForgeMeta | None,
        file_override: tuple[int | None, str | None, str | None] | None = None,
    ) -> None:
        ugc_id = mod.ugc_id
        if ugc_id is None:
            return
        mod, cf_meta = self._apply_override(mod, cf_meta, file_override)
        display_name = self._display_name(mod, cf_meta)
        try:
            settings = self._get_settings()
            allow_dist = cf_meta.allow_mod_distribution if cf_meta else None
            if allow_dist is None:
                allow_dist = mod.allow_mod_distribution
            if allow_dist is False:
                self._finish_item(batch_id, ugc_id, DownloadTaskState.skipped, DISTRIBUTION_BLOCKED_MESSAGE)
                return
            api_key = (settings.cf_api_key or "").strip()
            with httpx.Client(
                timeout=API_TIMEOUT_SECONDS,
                follow_redirects=True,
                transport=self._transport,
            ) as api_client, httpx.Client(
                timeout=DOWNLOAD_TIMEOUT_SECONDS,
                follow_redirects=True,
                transport=self._transport,
            ) as download_client:
                url, blocked = self._resolve_url(api_client, mod, cf_meta, api_key)
                if blocked:
                    self._finish_item(batch_id, ugc_id, DownloadTaskState.skipped, blocked)
                    return
                if not url:
                    self._finish_item(batch_id, ugc_id, DownloadTaskState.skipped, NO_URL_MESSAGE)
                    return
                self._update_item(batch_id, ugc_id, status=DownloadTaskState.downloading, error=None)
                filename, data = self._stream_download_with_fallback(
                    download_client,
                    batch_id,
                    ugc_id,
                    cf_meta,
                    url,
                    api_key=api_key,
                )
            self._update_item(batch_id, ugc_id, filename=filename)
            self._update_item(batch_id, ugc_id, status=DownloadTaskState.ingesting)
            vault = self._get_vault()
            item = vault.ingest_upload(
                filename,
                data,
                ugc_id=ugc_id,
                display_name=display_name,
                auto_deploy=True,
            )
            self._update_item(
                batch_id,
                ugc_id,
                status=DownloadTaskState.completed,
                error=None,
                vault_item_id=item.item_id,
            )
            self._notify_ingested()
        except Exception as exc:
            self._finish_item(batch_id, ugc_id, DownloadTaskState.failed, self._describe_error(exc))
        except BaseException as exc:
            self._finish_item(batch_id, ugc_id, DownloadTaskState.failed, self._describe_error(exc))
            raise

    def _call_on_ingested(self) -> None:
        if self._on_ingested is None:
            return
        self._on_ingested()

    def _notify_ingested(self) -> None:
        try:
            self._call_on_ingested()
        except Exception:
            return

    @staticmethod
    def _describe_error(exc: BaseException) -> str:
        if isinstance(exc, ValueError) and str(exc):
            return str(exc)
        if isinstance(exc, httpx.HTTPStatusError):
            status = exc.response.status_code
            if status == 401:
                return "下载失败（HTTP 401）：CurseForge API Key 无效或未配置，请在设置中检查"
            if status == 403:
                return "下载失败（HTTP 403）：游戏（CF4S）或作者禁用第三方直链下载，请在游戏内订阅后备份至安全库或网页手动下载"
            if status == 404:
                return "下载失败（HTTP 404）：文件不存在或已下架，请重新同步元数据或网页手动下载"
            return f"下载失败：HTTP {status}"
        detail = str(exc).strip()
        return f"{type(exc).__name__}: {detail}" if detail else type(exc).__name__


__all__ = ["DownloadManager", "MAX_DOWNLOAD_BYTES"]
