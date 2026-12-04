from __future__ import annotations

import threading
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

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
    to_public_settings,
    update_settings,
)
from backend.curseforge import sync_curseforge_metadata
from backend.db import Database
from backend.models import (
    BackupRecord,
    CurseForgeSyncRequest,
    CurseForgeSyncResult,
    ModStatePatch,
    RescueResult,
    RestoreResult,
    ScanSnapshot,
    SettingsPublic,
    SettingsUpdate,
    VaultItemRecord,
)
from backend.scanner import collect_known_local_meta, resolve_preset_thumbnail, scan_workspace
from backend.vault import VaultManager

APP_VERSION = "0.1.0"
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
    def __init__(self, root_dir: Path | None, cf_transport: httpx.AsyncBaseTransport | None) -> None:
        self.paths: RuntimePaths = default_runtime_paths(root_dir)
        self.cf_transport = cf_transport
        self.cache = _SnapshotCache()
        self._vault_managers: dict[str, VaultManager] = {}
        self._vault_lock = threading.RLock()
        self.db = Database(self.paths.db_path)

    def close(self) -> None:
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

    def _scan(self) -> ScanSnapshot:
        return scan_workspace(self.paths, load_settings(self.paths), self.db)

    def current_snapshot(self) -> ScanSnapshot:
        snapshot = self.cache.get()
        if snapshot is None:
            snapshot = self.cache.set(self._scan())
        return snapshot

    def refresh_snapshot(self) -> ScanSnapshot:
        return self.cache.set(self._scan())

    def invalidate(self) -> None:
        self.cache.invalidate()

    def frontend_dist(self) -> Path | None:
        dist = Path(self.paths.root_dir).joinpath(*FRONTEND_BUILD_DIR_PARTS)
        try:
            if dist.is_dir():
                return dist
        except OSError:
            return None
        return None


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


def _register_shell_routes(application: FastAPI, state: _AppState) -> None:
    @application.get("/api/health")
    def health() -> dict[str, str]:
        return {"status": "ok", "version": APP_VERSION}

    @application.get("/api/scan", response_model=ScanSnapshot)
    async def get_scan() -> ScanSnapshot:
        return await anyio.to_thread.run_sync(state.refresh_snapshot)

    @application.post("/api/scan/refresh", response_model=ScanSnapshot)
    async def refresh_scan() -> ScanSnapshot:
        return await anyio.to_thread.run_sync(state.refresh_snapshot)

    @application.get("/api/settings", response_model=SettingsPublic)
    def get_settings() -> SettingsPublic:
        return to_public_settings(state.paths, load_settings(state.paths))

    @application.put("/api/settings", response_model=SettingsPublic)
    async def put_settings(patch: SettingsUpdate) -> SettingsPublic:
        settings = await anyio.to_thread.run_sync(update_settings, state.paths, patch)
        state.invalidate()
        return to_public_settings(state.paths, settings)

    @application.post("/api/curseforge/sync", response_model=CurseForgeSyncResult)
    async def curseforge_sync(req: CurseForgeSyncRequest | None = None) -> CurseForgeSyncResult:
        request = req if req is not None else CurseForgeSyncRequest()
        snapshot = await anyio.to_thread.run_sync(state.current_snapshot)
        settings = load_settings(state.paths)
        if request.mod_ids:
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

    @application.get("/api/presets/{preset_key:path}/thumbnail", response_class=FileResponse)
    async def preset_thumbnail(preset_key: str) -> FileResponse:
        settings = load_settings(state.paths)
        thumbnail = await anyio.to_thread.run_sync(
            resolve_preset_thumbnail, Path(settings.inzoi_docs), preset_key
        )
        if thumbnail is None:
            raise HTTPException(status_code=404, detail="预设缩略图不存在")
        return FileResponse(thumbnail)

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
        return FileResponse(index)


def create_app(
    root_dir: Path | None = None,
    cf_transport: httpx.AsyncBaseTransport | None = None,
) -> FastAPI:
    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        try:
            yield
        finally:
            application.state.ctx.close()

    application = FastAPI(title="inZOI Mod Manager", version=APP_VERSION, lifespan=lifespan)
    state = _AppState(root_dir, cf_transport)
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

    _register_shell_routes(application, state)
    return application


app = create_app()
