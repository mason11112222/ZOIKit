from __future__ import annotations

import re
import threading
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4

import anyio
import httpx
from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from backend.config import (
    RuntimePaths,
    default_runtime_paths,
    load_settings,
    resolve_downloads_dir,
    resolve_frontend_dist,
    resolve_vault_dir,
    to_public_settings,
    update_settings,
)
from backend.curseforge import (
    CurseForgeProxyCache,
    fallback_url,
    fetch_cf_categories,
    fetch_cf_mod_detail,
    search_cf_mods,
    store_mod_to_cf_meta,
    sync_curseforge_metadata,
    test_cf_connection,
)
from backend.db import Database
from backend.downloader import DownloadManager
from backend.game import is_game_running, launch_game, open_allowed_path
from backend.models import (
    BackupRecord,
    BackupRestoreRequest,
    BackupRestoreResult,
    CanvasDependencyCheckRequest,
    CanvasDependencyCheckResponse,
    CanvasDependencyItem,
    CanvasPresetMetaRecord,
    CanvasPresetMetaRequest,
    CurseForgeCategoriesResponse,
    CurseForgeInstallRequest,
    CurseForgeModDetail,
    CurseForgeModFile,
    CurseForgeSearchResponse,
    CurseForgeSyncRequest,
    CurseForgeSyncResult,
    CurseForgeTestResult,
    DeferredDuplicateCleanupResult,
    DownloadBatchStatus,
    DownloadStartRequest,
    DownloadStatusResponse,
    IngestLocalRequest,
    IngestLocalResult,
    LaunchGameRequest,
    LaunchGameResult,
    ModPresence,
    ModProfileRecord,
    ModStateBatchRequest,
    ModStateBatchResult,
    ModStatePatch,
    OpenPathRequest,
    OrphanCleanupRequest,
    OrphanCleanupResult,
    PresetBatchDeleteRequest,
    PresetBatchDeleteResult,
    PresetDeleteRequest,
    PresetDeleteResult,
    PresetPromoteRequest,
    PresetPromoteResult,
    ProfileApplyResult,
    ProfileCreateRequest,
    ProfileDiffResult,
    RescueResult,
    RestoreResult,
    ScanSnapshot,
    AppSettings,
    SettingsPublic,
    SettingsUpdate,
    TempCleanupResult,
    UpdateCheckResult,
    VaultItemRecord,
    WatcherHintRecord,
    WatcherHintRequest,
    WatcherStatus,
    WatcherToggleRequest,
)
from backend.profiles import ProfileManager, cleanup_orphan_vault_items
from backend.scanner import (
    APPEARANCES_PREFIX,
    CANVAS_DIR,
    DEFERRED_PREFIX,
    ON_DISK_PRESENCES,
    PRESET_META_FILENAME,
    PRESET_SOURCES,
    collect_known_local_meta,
    locate_preset,
    parse_preset_dependencies,
    parse_preset_mods,
    read_json_object,
    resolve_preset_dir,
    resolve_preset_thumbnail,
    safe_resolve,
    scan_workspace,
)
from backend.updater import ReleaseUpdateChecker
from backend.vault import VaultManager, _clear_readonly, _is_link, _is_safe_path_component, _remove_path
from backend.watcher import DownloadsWatcher

APP_VERSION = "0.5.2"
CORS_ALLOW_ORIGINS = (
    "http://127.0.0.1:5173",
    "http://localhost:5173",
    "http://127.0.0.1:18849",
    "http://localhost:18849",
)
CORS_ALLOW_ORIGIN_REGEX = r"chrome-extension://.*"
CORS_ALLOW_METHODS = ("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS")
CORS_ALLOW_HEADERS = ("*",)
FRONTEND_BUILD_DIR_PARTS = ("frontend", "dist")
ASSETS_MOUNT_PATH = "/assets"
API_PATH_PREFIX = "api"
UPLOAD_CHUNK_BYTES = 1024 * 1024


def _delete_local_preset(inzoi_docs: Path, req: PresetDeleteRequest) -> PresetDeleteResult:
    invalid = HTTPException(status_code=400, detail="无效的预设标识")
    located = locate_preset(req.preset_key)
    if located is None:
        raise invalid
    _, prefix, name = located
    if not _is_safe_path_component(name):
        raise invalid

    resolved = resolve_preset_dir(inzoi_docs, req.preset_key)
    docs = safe_resolve(inzoi_docs)
    if resolved is None or docs is None:
        raise invalid
    canvas = docs / CANVAS_DIR
    category = canvas.joinpath(*prefix)
    # Only the last component may be a link. Delete via its original name.
    if safe_resolve(category) != category or not resolved.is_relative_to(canvas):
        raise invalid
    protected = {canvas}
    for source in PRESET_SOURCES:
        parts = source.prefix.split("/")
        protected.update(canvas.joinpath(*parts[:depth]) for depth in range(1, len(parts) + 1))
    if resolved in protected:
        raise invalid

    directory = category / name
    if not directory.is_dir():
        raise HTTPException(status_code=404, detail="本地预设目录不存在")
    _clear_readonly(directory)
    _remove_path(directory)
    return PresetDeleteResult(
        preset_key=req.preset_key, preset_id=directory.name, deleted=True, path=str(directory)
    )


def _preset_mutation_roots(docs: Path) -> tuple[Path, Path]:
    canvas = docs.resolve() / CANVAS_DIR
    active = canvas / APPEARANCES_PREFIX
    deferred = canvas / DEFERRED_PREFIX
    for path in (canvas, active, deferred.parent, deferred):
        if _is_link(path) or safe_resolve(path) != path:
            raise ValueError("预设目录路径不安全")
    return active, deferred


def _deferred_preset_name(key: str) -> str:
    located = locate_preset(key)
    if located is None or not located[0].is_deferred or not _is_safe_path_component(located[2]):
        raise ValueError("无效的暂缓预设标识")
    return located[2]


def _has_safe_preset_meta(directory: Path) -> bool:
    meta = directory / PRESET_META_FILENAME
    return (
        not _is_link(directory)
        and safe_resolve(directory) == directory
        and directory.is_dir()
        and not _is_link(meta)
        and safe_resolve(meta) == meta
        and meta.is_file()
    )


def _preset_richness_score(directory: Path) -> tuple[int, int, int, int]:
    meta_path = directory / PRESET_META_FILENAME
    meta = read_json_object(meta_path)
    mod_ids, _ = parse_preset_mods(meta)
    texture_deps, printer3d_deps = parse_preset_dependencies(meta)
    file_count = 0
    total_bytes = 0
    for entry in directory.rglob("*"):
        try:
            if entry == meta_path or _is_link(entry) or not entry.is_file():
                continue
            file_count += 1
            total_bytes += entry.stat().st_size
        except OSError:
            continue
    return (len(texture_deps) + len(printer3d_deps), len(mod_ids), file_count, total_bytes)


def _replace_active_with_deferred(active_dir: Path, deferred_dir: Path) -> None:
    backup = active_dir.parent / f".{active_dir.name}.zoikit-replacing-{uuid4().hex[:8]}"
    _clear_readonly(active_dir)
    _clear_readonly(deferred_dir)
    active_dir.rename(backup)
    try:
        deferred_dir.rename(active_dir)
    except OSError:
        try:
            backup.rename(active_dir)
        except OSError:
            pass
        raise
    _clear_readonly(backup)
    _remove_path(backup)


def _upload_too_large(filename: str) -> HTTPException:
    return HTTPException(status_code=413, detail=f"上传文件过大：{filename}")


def _read_upload_sync(upload: UploadFile) -> bytes:
    chunks: list[bytes] = []
    while True:
        chunk = upload.file.read(UPLOAD_CHUNK_BYTES)
        if not chunk:
            break
        chunks.append(chunk)
    return b"".join(chunks)


async def _read_upload(upload: UploadFile) -> bytes:
    try:
        return await anyio.to_thread.run_sync(_read_upload_sync, upload)
    except OSError as exc:
        raise HTTPException(status_code=400, detail=f"读取上传文件失败：{exc}") from exc
    except (ValueError, RuntimeError) as exc:
        raise _upload_too_large(upload.filename or "") from exc


def _is_within(path: Path, root: Path) -> bool:
    return path == root or root in path.parents


class _SnapshotCache:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._snapshot: ScanSnapshot | None = None

    def get(self) -> ScanSnapshot | None:
        with self._lock:
            return self._snapshot

    def set(self, snapshot: ScanSnapshot) -> ScanSnapshot:
        with self._lock:
            self._snapshot = snapshot
            return snapshot

    def invalidate(self) -> None:
        with self._lock:
            self._snapshot = None


class _AppState:
    def __init__(
        self,
        root_dir: Path | None,
        cf_transport: httpx.AsyncBaseTransport | None,
        download_transport: httpx.BaseTransport | None = None,
        game_running_checker: Callable[[], bool] | None = None,
        game_launcher: Callable[[str], LaunchGameResult] | None = None,
    ) -> None:
        self.paths: RuntimePaths = default_runtime_paths(root_dir)
        self.cf_transport = cf_transport
        self.cf_proxy_cache = CurseForgeProxyCache()
        self._game_running_checker = game_running_checker or is_game_running
        self._game_launcher = game_launcher or launch_game
        self.cache = _SnapshotCache()
        self.preset_mutation_lock = threading.Lock()
        self._vault_managers: dict[str, VaultManager] = {}
        self._vault_lock = threading.RLock()
        self.db = Database(self.paths.db_path)
        self.downloader = DownloadManager(
            get_vault=self.vault,
            get_settings=lambda: load_settings(self.paths),
            db=self.db,
            on_ingested=self.invalidate,
            transport=download_transport,
        )
        self.watcher = DownloadsWatcher(
            get_vault=self.vault,
            get_settings=lambda: load_settings(self.paths),
            get_snapshot=self.current_snapshot,
            db=self.db,
            on_ingested=self.invalidate,
        )
        self.profiles = ProfileManager(paths=self.paths, db=self.db, get_vault=self.vault)

    def startup(self) -> None:
        if load_settings(self.paths).watcher_enabled:
            self.watcher.start()

    def close(self) -> None:
        self.watcher.stop()
        self.downloader.shutdown()
        self.db.close()

    def vault(self) -> VaultManager:
        settings = load_settings(self.paths)
        key = "\x00".join(
            (
                settings.inzoi_docs,
                settings.cfcore_dir,
                settings.paks_mods_dir,
                settings.vault_dir,
                settings.deploy_mode.value,
                settings.main_save_id,
            )
        )
        with self._vault_lock:
            manager = self._vault_managers.get(key)
            if manager is None:
                manager = VaultManager(self.paths, settings, self.db)
                self._vault_managers = {key: manager}
            return manager

    def is_game_running(self) -> bool:
        """安全调用注入的游戏进程检测器：任何异常都视为游戏未运行。"""
        try:
            return bool(self._game_running_checker())
        except Exception:
            return False

    def _scan(self) -> ScanSnapshot:
        return scan_workspace(
            self.paths,
            load_settings(self.paths),
            self.db,
            game_running=self.is_game_running(),
        )

    def current_snapshot(self) -> ScanSnapshot:
        with self.preset_mutation_lock:
            snapshot = self.cache.get()
            if snapshot is None:
                snapshot = self.cache.set(self._scan())
            return snapshot

    def refresh_snapshot(self) -> ScanSnapshot:
        with self.preset_mutation_lock:
            return self.cache.set(self._scan())

    def invalidate(self) -> None:
        self.cache.invalidate()

    def frontend_dist(self) -> Path | None:
        return resolve_frontend_dist(self.paths)


def _resolve_static_file(dist: Path, relative: str) -> Path | None:
    relative_path = Path(relative.lstrip("/"))
    if not relative_path.parts or any(part in {".", ".."} for part in relative_path.parts):
        return None
    try:
        root = dist.resolve()
        candidate = (root / relative_path).resolve()
        if not _is_within(candidate, root) or not candidate.is_file():
            return None
    except (OSError, RuntimeError, ValueError):
        return None
    return candidate


def _register_shell_routes(
    application: FastAPI, state: _AppState, update_checker: ReleaseUpdateChecker
) -> None:
    @application.get("/api/health")
    def health() -> dict[str, object]:
        return {
            "status": "ok",
            "version": APP_VERSION,
            "game_running": state.is_game_running(),
        }

    @application.get("/api/app/update-check", response_model=UpdateCheckResult)
    async def check_app_update(force: bool = False) -> UpdateCheckResult:
        return await update_checker.check(force)

    @application.get("/api/scan", response_model=ScanSnapshot)
    async def get_scan() -> ScanSnapshot:
        return await anyio.to_thread.run_sync(state.refresh_snapshot)

    @application.post("/api/scan/refresh", response_model=ScanSnapshot)
    async def refresh_scan() -> ScanSnapshot:
        return await anyio.to_thread.run_sync(state.refresh_snapshot)

    @application.get("/api/settings", response_model=SettingsPublic)
    def get_settings() -> SettingsPublic:
        settings = load_settings(state.paths)
        return public_settings(settings)

    def public_settings(settings: AppSettings) -> SettingsPublic:
        return to_public_settings(state.paths, settings).model_copy(
            update={
                "canvas_sniffer_logging": settings.canvas_sniffer_logging,
                "orphan_mod_alerts": settings.orphan_mod_alerts,
            }
        )

    @application.patch("/api/settings", response_model=SettingsPublic)
    @application.put("/api/settings", response_model=SettingsPublic)
    async def put_settings(patch: SettingsUpdate) -> SettingsPublic:
        previous_key = load_settings(state.paths).cf_api_key
        settings = await anyio.to_thread.run_sync(update_settings, state.paths, patch)
        state.invalidate()
        if settings.cf_api_key != previous_key:
            # API Key 变更后旧缓存可能来自其他 Key 的命名空间，直接清空代理缓存。
            state.cf_proxy_cache.clear()
        if settings.watcher_enabled:
            if not state.watcher.get_status().running:
                await anyio.to_thread.run_sync(state.watcher.start)
            else:
                await anyio.to_thread.run_sync(state.watcher.reload_settings)
        elif state.watcher.get_status().running:
            await anyio.to_thread.run_sync(state.watcher.stop)
        return public_settings(settings)

    @application.post("/api/curseforge/sync", response_model=CurseForgeSyncResult)
    async def curseforge_sync(req: CurseForgeSyncRequest | None = None) -> CurseForgeSyncResult:
        request = req if req is not None else CurseForgeSyncRequest()
        snapshot = await anyio.to_thread.run_sync(state.current_snapshot)
        settings = load_settings(state.paths)
        if request.mod_ids is not None:
            ugc_ids = [ugc_id for ugc_id in dict.fromkeys(request.mod_ids) if ugc_id >= 0]
        else:
            ugc_ids = list(dict.fromkeys(mod.ugc_id for mod in snapshot.mods if mod.ugc_id is not None))
        result = await sync_curseforge_metadata(
            state.db,
            ugc_ids,
            settings.cf_api_key,
            collect_known_local_meta(snapshot),
            force_refresh=request.force_refresh,
            transport=state.cf_transport,
        )
        state.invalidate()
        return result

    @application.post("/api/canvas/check-dependencies", response_model=CanvasDependencyCheckResponse)
    def check_canvas_dependencies(request: CanvasDependencyCheckRequest) -> CanvasDependencyCheckResponse:
        def normalize_slug(value: str | None) -> str | None:
            return value.lower() if value and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9-]{0,255}", value) else None

        def url_slug(url: str | None) -> str | None:
            try:
                return normalize_slug(urlsplit(url or "").path.rstrip("/").rsplit("/", 1)[-1])
            except ValueError:
                return None

        hints = {hint.ugc_id: hint for hint in reversed(request.hints)}
        ids = [
            ugc_id for ugc_id in dict.fromkeys([*request.ugc_ids, *(hint.ugc_id for hint in request.hints)])
            if ugc_id is not None and 0 < ugc_id <= 2**63 - 1
        ]
        slug_hints = {}
        for hint in request.hints:
            if (hint.ugc_id is None or not 0 < hint.ugc_id <= 2**63 - 1) and (slug := normalize_slug(hint.slug)):
                slug_hints.setdefault(slug, hint)
        result = CanvasDependencyCheckResponse(
            canvas_id=request.canvas_id, canvas_url=request.canvas_url, title=request.title or ""
        )
        if not ids and not slug_hints:
            return result

        snapshot_mods = state.current_snapshot().mods
        mods = {mod.ugc_id: mod for mod in snapshot_mods if mod.ugc_id is not None}
        cache = state.db.get_cf_mods(None if slug_hints else ids)
        local_by_slug = {}
        cache_by_slug = {}
        if slug_hints:
            for mod in snapshot_mods:
                if (slug := url_slug(mod.cf_url)) in slug_hints:
                    local_by_slug.setdefault(slug, mod)
            for meta in cache.values():
                if (slug := url_slug(meta.website_url)) in slug_hints:
                    cache_by_slug.setdefault(slug, meta)

        candidates = [(ugc_id, None, hints.get(ugc_id)) for ugc_id in ids]
        candidates.extend((None, slug, hint) for slug, hint in slug_hints.items())
        fields = set(CanvasDependencyItem.model_fields) - {"ugc_id", "slug", "key", "website_url"}
        seen_keys = set()
        for ugc_id, slug, hint in candidates:
            mod = mods.get(ugc_id) if slug is None else local_by_slug.get(slug)
            meta = cache.get(ugc_id) if slug is None else cache_by_slug.get(slug)
            if ugc_id is None:
                ugc_id = mod.ugc_id if mod else meta.ugc_id if meta else None
            key = f"cf:{ugc_id}" if ugc_id is not None else mod.key if mod else f"cf-slug:{slug}"
            if key in seen_keys:
                continue
            seen_keys.add(key)
            website_url = (
                (mod.cf_url if mod else None)
                or (meta.website_url if meta else None)
                or (hint.url if hint else None)
                or (fallback_url(ugc_id) if ugc_id is not None else f"https://www.curseforge.com/inzoi/search?search={slug}")
            )
            source = mod or meta
            values = source.model_dump(include=fields) if source else {}
            values.setdefault("presence", ModPresence.missing)
            values.setdefault("name", (hint.name if hint else None) or slug or f"CurseForge Mod #{ugc_id}")
            item = CanvasDependencyItem(
                ugc_id=ugc_id, slug=slug or normalize_slug(hint.slug if hint else None),
                key=key, website_url=website_url, **values
            )
            result.items.append(item)
            if item.presence in ON_DISK_PRESENCES:
                if item.enabled:
                    result.ready_count += 1
                else:
                    result.disabled_count += 1
            elif item.presence == ModPresence.vault_only:
                result.vault_only_count += 1
            else:
                result.missing_count += 1
        result.total = len(result.items)
        return result

    @application.post("/api/canvas/preset-meta", response_model=CanvasPresetMetaRecord)
    def upsert_canvas_preset_meta(req: CanvasPresetMetaRequest) -> CanvasPresetMetaRecord:
        preset_id = req.preset_id.strip().lower()
        if not preset_id:
            raise HTTPException(status_code=400, detail="无效的预设标识")
        count = req.unavailable_count
        if count is not None and not 0 <= count <= 2**63 - 1:
            raise HTTPException(status_code=400, detail="无效的不可用模组数量")
        author, count = state.db.upsert_canvas_preset_meta(preset_id, req.author_name, count)
        state.invalidate()
        return CanvasPresetMetaRecord(preset_id=preset_id, author_name=author, unavailable_count=count)

    @application.get("/api/presets/{preset_key:path}/thumbnail", response_class=FileResponse)
    async def preset_thumbnail(preset_key: str) -> FileResponse:
        settings = load_settings(state.paths)
        thumbnail = await anyio.to_thread.run_sync(
            resolve_preset_thumbnail, Path(settings.inzoi_docs), preset_key
        )
        if thumbnail is None:
            raise HTTPException(status_code=404, detail="预设缩略图不存在")
        return FileResponse(thumbnail)

    @application.post("/api/presets/delete", response_model=PresetDeleteResult)
    def delete_preset(req: PresetDeleteRequest) -> PresetDeleteResult:
        settings = load_settings(state.paths)
        with state.preset_mutation_lock:
            try:
                return _delete_local_preset(Path(settings.inzoi_docs), req)
            except OSError as exc:
                raise HTTPException(status_code=500, detail=f"删除本地预设失败：{exc}") from exc
            finally:
                state.invalidate()

    @application.post("/api/presets/delete-batch", response_model=PresetBatchDeleteResult)
    def delete_presets_batch(req: PresetBatchDeleteRequest) -> PresetBatchDeleteResult:
        docs = Path(load_settings(state.paths).inzoi_docs)
        deleted_keys: list[str] = []
        failed: dict[str, str] = {}
        with state.preset_mutation_lock:
            try:
                for key in dict.fromkeys(req.preset_keys):
                    try:
                        _delete_local_preset(docs, PresetDeleteRequest(preset_key=key))
                    except HTTPException as exc:
                        failed[key] = str(exc.detail)
                    except OSError as exc:
                        failed[key] = f"删除本地预设失败：{exc}"
                    else:
                        deleted_keys.append(key)
            finally:
                state.invalidate()
        return PresetBatchDeleteResult(deleted_keys=deleted_keys, failed=failed, deleted_count=len(deleted_keys))

    @application.post("/api/presets/promote", response_model=PresetPromoteResult)
    def promote_presets(req: PresetPromoteRequest) -> PresetPromoteResult:
        settings = load_settings(state.paths)
        promoted_keys: list[str] = []
        failed: dict[str, str] = {}
        with state.preset_mutation_lock:
            try:
                active, deferred = _preset_mutation_roots(Path(settings.inzoi_docs))
                occupied = {entry.name.casefold() for entry in active.iterdir()} if active.is_dir() else set()
                ready = {
                    deferred / preset.preset_id
                    for preset in scan_workspace(state.paths, settings, state.db).presets
                    if preset.can_promote
                } if req.preset_keys and deferred.is_dir() else set()
                for key in dict.fromkeys(req.preset_keys):
                    try:
                        name = _deferred_preset_name(key)
                        source = deferred / name
                        if not _has_safe_preset_meta(source):
                            raise ValueError("暂缓预设不存在或路径不安全")
                        target = active / name
                        if name.casefold() in occupied or target.exists() or _is_link(target):
                            raise ValueError("正式目录已存在同名预设")
                        if source not in ready:
                            raise ValueError("暂缓预设仍有缺失前置")
                        active.mkdir(exist_ok=True)
                        _clear_readonly(source)
                        # Keep promotion atomic even when an OS move would fall back to copying.
                        source.rename(target)
                    except ValueError as exc:
                        failed[key] = str(exc)
                    except OSError:
                        failed[key] = "无法移入正式目录，请检查目录权限或占用情况"
                    else:
                        occupied.add(name.casefold())
                        promoted_keys.append(key)
            except (ValueError, OSError, RuntimeError):
                failed.update(dict.fromkeys(req.preset_keys, "预设目录不可用或路径不安全"))
            finally:
                state.invalidate()
        return PresetPromoteResult(promoted_keys=promoted_keys, failed=failed, promoted_count=len(promoted_keys))

    @application.post("/api/presets/cleanup-deferred-duplicates", response_model=DeferredDuplicateCleanupResult)
    def cleanup_deferred_duplicates(preset_key: str | None = None) -> DeferredDuplicateCleanupResult:
        docs = Path(load_settings(state.paths).inzoi_docs)
        deleted_keys: list[str] = []
        failed: dict[str, str] = {}
        replaced_count = 0
        with state.preset_mutation_lock:
            try:
                active, deferred = _preset_mutation_roots(docs)
                active_entries: dict[str, list[Path]] = {}
                if active.is_dir():
                    for path in active.iterdir():
                        if _is_safe_path_component(path.name):
                            active_entries.setdefault(path.name.casefold(), []).append(path)
                keys = [preset_key] if preset_key is not None else [
                    f"{DEFERRED_PREFIX}/{path.name}"
                    for path in (deferred.iterdir() if deferred.is_dir() else ())
                    if path.name.casefold() in active_entries
                ]
                for key in keys:
                    try:
                        name = _deferred_preset_name(key)
                        source = deferred / name
                        if not _has_safe_preset_meta(source):
                            raise ValueError("暂缓预设不存在或路径不安全")
                        safe_actives = [
                            path for path in active_entries.get(name.casefold(), ()) if _has_safe_preset_meta(path)
                        ]
                        if not safe_actives:
                            raise ValueError("正式目录没有可验证的同名预设")
                        best_active = max(safe_actives, key=_preset_richness_score)
                        if _preset_richness_score(source) > _preset_richness_score(best_active):
                            _replace_active_with_deferred(best_active, source)
                            replaced_count += 1
                        else:
                            _clear_readonly(source)
                            _remove_path(source)
                    except ValueError as exc:
                        failed[key] = str(exc)
                    except OSError:
                        failed[key] = "无法清理暂缓副本，请检查目录权限或占用情况"
                    else:
                        deleted_keys.append(key)
            except (ValueError, OSError, RuntimeError):
                failed[preset_key or ""] = "预设目录不可用或路径不安全"
            finally:
                state.invalidate()
        return DeferredDuplicateCleanupResult(
            deleted_keys=deleted_keys,
            failed=failed,
            deleted_count=len(deleted_keys),
            replaced_count=replaced_count,
        )

    @application.get("/api/vault", response_model=list[VaultItemRecord])
    async def list_vault() -> list[VaultItemRecord]:
        snapshot = await anyio.to_thread.run_sync(state.current_snapshot)
        return snapshot.vault_items

    @application.post("/api/vault/ingest-upload", response_model=VaultItemRecord)
    async def ingest_upload(
        file: UploadFile = File(...),
        ugc_id: int | None = Form(default=None),
        display_name: str | None = Form(default=None),
    ) -> VaultItemRecord:
        content = await _read_upload(file)
        manager = state.vault()

        def ingest() -> VaultItemRecord:
            return manager.ingest_upload(
                file.filename or "",
                content,
                ugc_id=ugc_id,
                display_name=display_name,
            )

        try:
            item = await anyio.to_thread.run_sync(ingest)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except OSError as exc:
            raise HTTPException(status_code=500, detail=f"入库失败：{exc}") from exc
        state.invalidate()
        return item

    @application.post("/api/vault/rescue-managed", response_model=RescueResult)
    async def rescue_managed() -> RescueResult:
        manager = state.vault()
        result = await anyio.to_thread.run_sync(manager.rescue_managed_mods)
        state.invalidate()
        return result

    @application.post("/api/vault/restore", response_model=RestoreResult)
    async def restore_vault() -> RestoreResult:
        manager = state.vault()
        result = await anyio.to_thread.run_sync(manager.restore_all)
        state.invalidate()
        return result

    @application.post("/api/vault/{item_id}/deploy", response_model=VaultItemRecord)
    def deploy_item(item_id: str) -> VaultItemRecord:
        try:
            item = state.vault().deploy_item(item_id)
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail="Vault 条目不存在") from exc
        state.invalidate()
        return item

    @application.delete("/api/vault/{item_id}")
    def delete_item(item_id: str, undeploy: bool = Query(default=False)) -> dict[str, bool]:
        try:
            deleted = state.vault().delete_item(item_id, undeploy=undeploy)
        except OSError as exc:
            raise HTTPException(status_code=500, detail=f"删除失败：{exc}") from exc
        if not deleted:
            raise HTTPException(status_code=404, detail="Vault 条目不存在")
        state.invalidate()
        return {"deleted": True}

    @application.patch("/api/mods/{project_name}/state")
    def patch_mod_state(project_name: str, patch: ModStatePatch) -> dict:
        try:
            return state.vault().patch_mod_state(
                project_name,
                enabled=patch.enabled,
                load_order=patch.load_order,
                enable_on_lobby=patch.enable_on_lobby,
            )
        except OSError as exc:
            raise HTTPException(status_code=500, detail=f"写入 modstate 失败：{exc}") from exc
        finally:
            state.invalidate()

    @application.get("/api/backups", response_model=list[BackupRecord])
    def list_backups() -> list[BackupRecord]:
        return state.vault().list_backups()

    @application.post("/api/backups/modstate", response_model=BackupRecord)
    def backup_modstate() -> BackupRecord:
        record = state.vault().backup_modstate()
        if record is None:
            raise HTTPException(status_code=404, detail="modstate.json 尚不存在")
        return record

    @application.post("/api/downloads/start", response_model=DownloadBatchStatus)
    async def start_downloads(request: DownloadStartRequest | None = None) -> DownloadBatchStatus:
        req = request if request is not None else DownloadStartRequest()
        snapshot = await anyio.to_thread.run_sync(state.current_snapshot)
        try:
            return state.downloader.start_batch(snapshot, mod_ids=req.mod_ids, concurrency=req.concurrency)
        except RuntimeError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

    @application.get("/api/downloads/status", response_model=DownloadStatusResponse)
    def downloads_status() -> DownloadStatusResponse:
        return state.downloader.get_status()

    @application.get("/api/watcher/status", response_model=WatcherStatus)
    def watcher_status() -> WatcherStatus:
        return state.watcher.get_status()

    @application.post("/api/watcher/toggle", response_model=WatcherStatus)
    async def watcher_toggle(req: WatcherToggleRequest) -> WatcherStatus:
        await anyio.to_thread.run_sync(
            update_settings, state.paths, SettingsUpdate(watcher_enabled=req.enabled)
        )
        if req.enabled:
            return await anyio.to_thread.run_sync(state.watcher.start)
        return await anyio.to_thread.run_sync(state.watcher.stop)

    @application.post("/api/watcher/scan-now", response_model=WatcherStatus)
    async def watcher_scan_now() -> WatcherStatus:
        return await anyio.to_thread.run_sync(state.watcher.scan_once, False)

    @application.post("/api/watcher/hints", response_model=WatcherHintRecord)
    def watcher_add_hint(req: WatcherHintRequest) -> WatcherHintRecord:
        return state.watcher.add_hint(req)

    @application.delete("/api/watcher/hints/{hint_id}")
    def watcher_delete_hint(hint_id: str) -> dict[str, bool]:
        deleted = state.watcher.delete_hint(hint_id)
        if not deleted:
            raise HTTPException(status_code=404, detail="提示条目不存在")
        return {"deleted": True}

    @application.get("/api/profiles", response_model=list[ModProfileRecord])
    async def list_profiles() -> list[ModProfileRecord]:
        return await anyio.to_thread.run_sync(state.profiles.list_profiles)

    @application.post("/api/profiles", response_model=ModProfileRecord)
    async def create_profile(req: ProfileCreateRequest) -> ModProfileRecord:
        snapshot = await anyio.to_thread.run_sync(state.refresh_snapshot)
        try:
            return await anyio.to_thread.run_sync(state.profiles.create_profile, req, snapshot)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @application.put("/api/profiles/{profile_id}/capture", response_model=ModProfileRecord)
    def capture_profile(profile_id: str) -> ModProfileRecord:
        try:
            return state.profiles.capture_profile(profile_id)
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail="配置集不存在") from exc

    @application.post("/api/profiles/{profile_id}/apply", response_model=ProfileApplyResult)
    async def apply_profile(profile_id: str) -> ProfileApplyResult:
        try:
            result = await anyio.to_thread.run_sync(state.profiles.apply_profile, profile_id)
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail="配置集不存在") from exc
        except OSError as exc:
            raise HTTPException(status_code=500, detail=f"应用配置集失败：{exc}") from exc
        state.invalidate()
        return result

    @application.delete("/api/profiles/{profile_id}")
    def delete_profile(profile_id: str) -> dict[str, bool]:
        if not state.profiles.delete_profile(profile_id):
            raise HTTPException(status_code=404, detail="配置集不存在")
        return {"deleted": True}

    @application.post("/api/vault/cleanup-orphans", response_model=OrphanCleanupResult)
    async def cleanup_orphans(req: OrphanCleanupRequest | None = None) -> OrphanCleanupResult:
        request = req if req is not None else OrphanCleanupRequest()
        snapshot = await anyio.to_thread.run_sync(state.refresh_snapshot)
        result = await anyio.to_thread.run_sync(
            cleanup_orphan_vault_items, state.vault(), snapshot, request
        )
        if not result.dry_run and result.removed_count > 0:
            state.invalidate()
        return result

    # ------------------------------------------------------------------
    # Phase 3：批量启停 / 本地入库 / 快照回滚 / 维护 / 配置集差异
    # ------------------------------------------------------------------

    @application.put("/api/mods/state/batch", response_model=ModStateBatchResult)
    async def patch_mod_states_batch(req: ModStateBatchRequest) -> ModStateBatchResult:
        manager = state.vault()
        try:
            result = await anyio.to_thread.run_sync(manager.patch_mod_states_batch, req.items)
        except OSError as exc:
            raise HTTPException(status_code=500, detail=f"批量写入 modstate 失败：{exc}") from exc
        finally:
            state.invalidate()
        return result

    @application.post("/api/vault/ingest-local", response_model=IngestLocalResult)
    async def ingest_local(req: IngestLocalRequest) -> IngestLocalResult:
        manager = state.vault()
        try:
            result = await anyio.to_thread.run_sync(manager.ingest_local_mods, req.project_names)
        except OSError as exc:
            raise HTTPException(status_code=500, detail=f"本地 Mod 入库失败：{exc}") from exc
        finally:
            state.invalidate()
        return result

    @application.post("/api/backups/modstate/restore", response_model=BackupRestoreResult)
    async def restore_modstate_backup(req: BackupRestoreRequest) -> BackupRestoreResult:
        manager = state.vault()
        try:
            result = await anyio.to_thread.run_sync(manager.restore_backup, req.filename)
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=f"备份文件不存在：{req.filename}") from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except OSError as exc:
            raise HTTPException(status_code=500, detail=f"回滚 modstate 失败：{exc}") from exc
        finally:
            state.invalidate()
        return result

    @application.post("/api/maintenance/cleanup-temp", response_model=TempCleanupResult)
    async def cleanup_temp() -> TempCleanupResult:
        manager = state.vault()
        try:
            result = await anyio.to_thread.run_sync(manager.cleanup_temp_remnants)
        except OSError as exc:
            raise HTTPException(status_code=500, detail=f"清理临时内容失败：{exc}") from exc
        finally:
            state.invalidate()
        return result

    @application.get("/api/profiles/{profile_id}/diff", response_model=ProfileDiffResult)
    async def profile_diff(profile_id: str) -> ProfileDiffResult:
        try:
            return await anyio.to_thread.run_sync(state.profiles.diff_profile, profile_id)
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail="配置集不存在") from exc

    # ------------------------------------------------------------------
    # Phase 3：游戏启动 / 系统路径
    # ------------------------------------------------------------------

    @application.post("/api/game/launch", response_model=LaunchGameResult)
    async def launch(req: LaunchGameRequest | None = None) -> LaunchGameResult:
        request = req if req is not None else LaunchGameRequest()
        restored_count = 0
        if request.auto_restore:
            manager = state.vault()
            try:
                restore_result = await anyio.to_thread.run_sync(manager.restore_all)
            except OSError as exc:
                raise HTTPException(status_code=500, detail=f"启动前修复失败：{exc}") from exc
            finally:
                state.invalidate()
            restored_count = restore_result.restored_count
        executable = load_settings(state.paths).game_executable
        try:
            result = await anyio.to_thread.run_sync(state._game_launcher, executable)
        except FileNotFoundError as exc:
            raise HTTPException(status_code=400, detail=f"游戏可执行文件不存在：{exc}") from exc
        except OSError as exc:
            raise HTTPException(status_code=500, detail=f"启动游戏失败：{exc}") from exc
        if not isinstance(result, LaunchGameResult):
            result = LaunchGameResult.model_validate(result)
        return result.model_copy(update={"restored_count": restored_count})

    @application.post("/api/system/open-path")
    async def open_path(req: OpenPathRequest) -> dict[str, str]:
        settings = load_settings(state.paths)
        allowed_roots = [
            Path(settings.inzoi_docs),
            Path(settings.cfcore_dir),
            Path(settings.paks_mods_dir),
            resolve_vault_dir(state.paths, settings),
            resolve_downloads_dir(settings),
        ]
        try:
            resolved = await anyio.to_thread.run_sync(open_allowed_path, req.path, allowed_roots)
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=f"路径不存在：{req.path}") from exc
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail="路径不在允许访问的目录范围内") from exc
        except OSError as exc:
            raise HTTPException(status_code=500, detail=f"打开路径失败：{exc}") from exc
        return {"opened": resolved}

    # ------------------------------------------------------------------
    # Phase 3：CurseForge 原生商店代理（TTL 内存缓存防限流）
    # ------------------------------------------------------------------

    @application.get("/api/curseforge/categories", response_model=CurseForgeCategoriesResponse)
    async def curseforge_categories(force_refresh: bool = Query(default=False)) -> CurseForgeCategoriesResponse:
        settings = load_settings(state.paths)
        return await fetch_cf_categories(
            settings.cf_api_key,
            cache=state.cf_proxy_cache,
            force_refresh=force_refresh,
            transport=state.cf_transport,
        )

    @application.get("/api/curseforge/search", response_model=CurseForgeSearchResponse)
    async def curseforge_search(
        search_filter: str = Query(default=""),
        category_id: int | None = Query(default=None),
        class_id: int | None = Query(default=None),
        sort_field: int = Query(default=2),
        sort_order: str = Query(default="desc"),
        index: int = Query(default=0),
        page_size: int = Query(default=24),
        force_refresh: bool = Query(default=False),
    ) -> CurseForgeSearchResponse:
        settings = load_settings(state.paths)
        return await search_cf_mods(
            settings.cf_api_key,
            search_filter=search_filter,
            category_id=category_id,
            class_id=class_id,
            sort_field=sort_field,
            sort_order=sort_order,
            index=index,
            page_size=page_size,
            cache=state.cf_proxy_cache,
            force_refresh=force_refresh,
            transport=state.cf_transport,
        )

    @application.get("/api/curseforge/mods/{mod_id}", response_model=CurseForgeModDetail)
    async def curseforge_mod_detail(
        mod_id: int, force_refresh: bool = Query(default=False)
    ) -> CurseForgeModDetail:
        settings = load_settings(state.paths)
        try:
            return await fetch_cf_mod_detail(
                settings.cf_api_key,
                mod_id,
                cache=state.cf_proxy_cache,
                force_refresh=force_refresh,
                transport=state.cf_transport,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc) or "CurseForge Mod 不存在") from exc
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=502, detail=f"CurseForge 上游请求失败：{exc}") from exc

    @application.post("/api/curseforge/mods/{mod_id}/install", response_model=DownloadBatchStatus)
    async def curseforge_install(
        mod_id: int, req: CurseForgeInstallRequest | None = None
    ) -> DownloadBatchStatus:
        request = req if req is not None else CurseForgeInstallRequest()
        settings = load_settings(state.paths)
        try:
            detail = await fetch_cf_mod_detail(
                settings.cf_api_key,
                mod_id,
                cache=state.cf_proxy_cache,
                transport=state.cf_transport,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc) or "CurseForge Mod 不存在") from exc
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=502, detail=f"CurseForge 上游请求失败：{exc}") from exc

        selected_file: CurseForgeModFile | None = None
        if request.file_id is not None:
            selected_file = next(
                (file for file in detail.files if file.file_id == request.file_id),
                None,
            )
            if selected_file is None:
                raise HTTPException(
                    status_code=400,
                    detail=f"Mod {mod_id} 不存在指定文件版本：{request.file_id}",
                )

        # 先写入最新/指定文件元数据，保证下载器能按商店快照定位直链。
        meta = store_mod_to_cf_meta(detail.mod, selected_file)
        state.db.upsert_cf_mods([meta])
        file_overrides: dict[int, tuple[int | None, str | None, str | None]] | None = None
        if selected_file is not None:
            file_overrides = {
                mod_id: (selected_file.file_id, selected_file.file_name or None, selected_file.download_url)
            }
        snapshot = await anyio.to_thread.run_sync(state.refresh_snapshot)
        try:
            return state.downloader.start_batch(
                snapshot,
                mod_ids=[mod_id],
                concurrency=settings.download_concurrency,
                file_overrides=file_overrides,
            )
        except RuntimeError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @application.post("/api/curseforge/test-connection", response_model=CurseForgeTestResult)
    async def curseforge_test_connection() -> CurseForgeTestResult:
        settings = load_settings(state.paths)
        return await test_cf_connection(settings.cf_api_key, transport=state.cf_transport)

    @application.api_route("/{full_path:path}", methods=["GET", "HEAD"], include_in_schema=False)
    async def spa_fallback(full_path: str) -> FileResponse:
        dist = state.frontend_dist()
        if dist is None:
            raise HTTPException(status_code=404, detail="前端构建产物不存在，请先在 frontend 目录执行构建")
        if full_path.partition("/")[0] == API_PATH_PREFIX:
            raise HTTPException(status_code=404, detail="接口不存在")
        if full_path:
            exact = _resolve_static_file(dist, full_path)
            if exact is not None:
                return FileResponse(exact)
        index = _resolve_static_file(dist, "index.html")
        if index is None:
            raise HTTPException(status_code=404, detail="前端入口 index.html 不存在")
        return FileResponse(index, headers={"Cache-Control": "no-store, no-cache, must-revalidate"})


def create_app(
    root_dir: Path | None = None,
    cf_transport: httpx.AsyncBaseTransport | None = None,
    download_transport: httpx.BaseTransport | None = None,
    game_running_checker: Callable[[], bool] | None = None,
    game_launcher: Callable[[str], LaunchGameResult] | None = None,
    update_transport: httpx.AsyncBaseTransport | None = None,
) -> FastAPI:
    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        context = application.state.ctx
        context.startup()
        try:
            yield
        finally:
            context.close()

    application = FastAPI(title="ZOIKit", version=APP_VERSION, lifespan=lifespan)
    state = _AppState(
        root_dir,
        cf_transport,
        download_transport,
        game_running_checker=game_running_checker,
        game_launcher=game_launcher,
    )
    application.state.ctx = state
    application.add_middleware(
        CORSMiddleware,
        allow_origins=list(CORS_ALLOW_ORIGINS),
        allow_origin_regex=CORS_ALLOW_ORIGIN_REGEX,
        allow_methods=list(CORS_ALLOW_METHODS),
        allow_headers=list(CORS_ALLOW_HEADERS),
    )

    dist = state.frontend_dist()
    if dist is not None:
        assets = dist / "assets"
        try:
            assets_present = assets.is_dir()
        except OSError:
            assets_present = False
        if assets_present:
            try:
                application.mount(ASSETS_MOUNT_PATH, StaticFiles(directory=assets), name="assets")
            except (OSError, RuntimeError):
                pass

    _register_shell_routes(application, state, ReleaseUpdateChecker(APP_VERSION, update_transport))
    return application


app = create_app()
