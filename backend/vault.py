from __future__ import annotations

import json
import ntpath
import os
import shutil
import sqlite3
import subprocess
import tempfile
import threading
import uuid
import zipfile
from datetime import UTC, datetime
from pathlib import Path, PureWindowsPath

from backend.config import RuntimePaths, resolve_vault_dir
from backend.db import Database
from backend.models import (
    AppSettings,
    BackupRecord,
    BackupRestoreResult,
    DeployMode,
    IngestLocalResult,
    ModStateBatchItem,
    ModStateBatchResult,
    ModStateResult,
    RescueResult,
    RestoreResult,
    TempCleanupResult,
    VaultItemKind,
    VaultItemRecord,
)

MAX_BACKUPS = 30
BACKUP_NAME_FORMAT = "%Y%m%d_%H%M%S_%f"
UNSAFE_NAME_CHARS = frozenset('/\\:*?"<>|')
TEMP_PREFIX = ".tmp_"
MANIFEST_NAME = "manifest.json"
MANAGED_GAME_ID = "88849"
IGNORED_TOP_LEVEL_DIRS = frozenset({"__MACOSX"})
MODDING_DIR_NAME = ".modding"
MANAGER_SETTING_NAME = "manager_setting.json"
PROTECTED_TEMP_NAMES = frozenset({MODDING_DIR_NAME, MANAGED_GAME_ID, MANAGER_SETTING_NAME})


class VaultManager:
    def __init__(self, paths: RuntimePaths, settings: AppSettings, db: Database) -> None:
        self.paths = paths
        self.settings = settings
        self.db = db
        self._lock = threading.RLock()

    @property
    def vault_dir(self) -> Path:
        return resolve_vault_dir(self.paths, self.settings)

    @property
    def mods_dir(self) -> Path:
        return Path(self.settings.inzoi_docs) / "Mods"

    @property
    def modstate_path(self) -> Path:
        return self.mods_dir / ".modding" / "modstate.json"

    @property
    def paks_dir(self) -> Path:
        return Path(self.settings.paks_mods_dir)

    def list_backups(self) -> list[BackupRecord]:
        backups_dir = self.paths.backups_dir
        if not backups_dir.is_dir():
            return []
        records: list[BackupRecord] = []
        for entry in backups_dir.glob("modstate_*.json"):
            try:
                stat = entry.stat()
            except OSError:
                continue
            if not entry.is_file():
                continue
            created_at = _timestamp_from_name(entry.stem) or datetime.fromtimestamp(
                stat.st_mtime, UTC
            ).isoformat(timespec="seconds")
            records.append(
                BackupRecord(
                    filename=entry.name,
                    path=str(entry),
                    created_at=created_at,
                    size_bytes=stat.st_size,
                )
            )
        records.sort(key=lambda record: (record.filename, record.created_at), reverse=True)
        return records

    def backup_modstate(self) -> BackupRecord | None:
        with self._lock:
            if not self.modstate_path.is_file():
                return None
            backups_dir = self.paths.backups_dir
            backups_dir.mkdir(parents=True, exist_ok=True)
            stamp = datetime.now(UTC).strftime(BACKUP_NAME_FORMAT)
            target = backups_dir / f"modstate_{stamp}.json"
            counter = 1
            while target.exists():
                target = backups_dir / f"modstate_{stamp}_{counter}.json"
                counter += 1
            self._write_bytes_atomic(target, self.modstate_path.read_bytes())
            self._prune_backups()
            stat = target.stat()
            created_at = _timestamp_from_name(target.stem) or datetime.now(UTC).isoformat(
                timespec="seconds"
            )
            return BackupRecord(
                filename=target.name,
                path=str(target),
                created_at=created_at,
                size_bytes=stat.st_size,
            )

    def _read_modstate_raw(self) -> dict:
        path = self.modstate_path
        fallback = self._empty_modstate()
        if not path.is_file():
            return fallback
        try:
            raw = json.loads(path.read_text(encoding="utf-8-sig"))
        except (OSError, UnicodeDecodeError, json.JSONDecodeError):
            return fallback
        if not isinstance(raw, dict) or not isinstance(raw.get("Mods"), dict):
            return fallback
        raw.setdefault("SchemaVersion", 1)
        raw.setdefault("GameVersion", "")
        return raw

    def _write_modstate_atomic(self, data: dict) -> BackupRecord | None:
        with self._lock:
            backup = self.backup_modstate()
            path = self.modstate_path
            path.parent.mkdir(parents=True, exist_ok=True)
            payload = json.dumps(data, indent=2, ensure_ascii=False)
            handle, temp_name = tempfile.mkstemp(dir=path.parent, prefix=TEMP_PREFIX, suffix=".tmp")
            temp_path = Path(temp_name)
            try:
                with os.fdopen(handle, "w", encoding="utf-8", newline="\n") as stream:
                    stream.write(payload)
                    stream.flush()
                    os.fsync(stream.fileno())
                os.replace(temp_path, path)
            except BaseException:
                temp_path.unlink(missing_ok=True)
                raise
            return backup

    def patch_mod_state(
        self,
        project_name: str,
        enabled: bool | None = None,
        load_order: int | None = None,
        enable_on_lobby: bool | None = None,
    ) -> dict:
        with self._lock:
            data = self._read_modstate_raw()
            mods = data["Mods"]
            entry = mods.get(project_name)
            if not isinstance(entry, dict):
                entry = self._default_mod_entry(mods)
                mods[project_name] = entry
            if enabled is not None:
                entry["bEnable"] = bool(enabled)
                self._sync_pak_deployment(project_name, bool(enabled))
            if load_order is not None:
                entry["LoadOrder"] = int(load_order)
            if enable_on_lobby is not None:
                entry["bEnableOnLobby"] = bool(enable_on_lobby)
            self._write_modstate_atomic(data)
            self.db.update_vault_item_state(project_name, enabled=enabled, load_order=load_order)
            result = {
                "project_name": project_name,
                "enabled": bool(entry.get("bEnable", True)),
                "load_order": int(entry.get("LoadOrder", 0) or 0),
            }
            if enable_on_lobby is not None:
                result["enable_on_lobby"] = bool(entry.get("bEnableOnLobby", False))
            return result

    def patch_mod_states_batch(self, items: list[ModStateBatchItem]) -> ModStateBatchResult:
        with self._lock:
            if not items:
                return ModStateBatchResult(updated_count=0, items=[], backup_path=None)
            data = self._read_modstate_raw()
            mods = data["Mods"]
            results: list[ModStateResult] = []
            db_updates: list[tuple[str, bool | None, int | None]] = []
            for patch in items:
                project_name = patch.project_name
                entry = mods.get(project_name)
                if not isinstance(entry, dict):
                    entry = self._default_mod_entry(mods)
                    mods[project_name] = entry
                if patch.enabled is not None:
                    entry["bEnable"] = bool(patch.enabled)
                    kind, deployed = self._sync_pak_deployment(project_name, bool(patch.enabled))
                else:
                    kind, deployed = self._probe_pak_deployment(project_name)
                if patch.load_order is not None:
                    entry["LoadOrder"] = int(patch.load_order)
                if patch.enable_on_lobby is not None:
                    entry["bEnableOnLobby"] = bool(patch.enable_on_lobby)
                db_updates.append((project_name, patch.enabled, patch.load_order))
                results.append(
                    ModStateResult(
                        project_name=project_name,
                        enabled=bool(entry.get("bEnable", True)),
                        load_order=int(entry.get("LoadOrder", 0) or 0),
                        enable_on_lobby=bool(entry.get("bEnableOnLobby", False)),
                        kind=kind,
                        deployed=deployed,
                    )
                )
            backup = self._write_modstate_atomic(data)
            for project_name, enabled, load_order in db_updates:
                self.db.update_vault_item_state(project_name, enabled=enabled, load_order=load_order)
            return ModStateBatchResult(
                updated_count=len(results),
                items=results,
                backup_path=None if backup is None else backup.path,
            )

    def restore_backup(self, filename: str) -> BackupRestoreResult:
        with self._lock:
            name = (filename or "").strip()
            if not name or Path(name).name != name or name in (".", "..") or ".." in name:
                raise FileNotFoundError(name)
            if "/" in name or "\\" in name:
                raise FileNotFoundError(name)
            backups_root = self.paths.backups_dir.resolve()
            target = (self.paths.backups_dir / name).resolve()
            if backups_root not in target.parents or target == backups_root or not target.is_file():
                raise FileNotFoundError(name)
            try:
                payload = json.loads(target.read_text(encoding="utf-8-sig"))
            except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
                raise ValueError("备份文件格式无效") from exc
            if not isinstance(payload, dict) or not isinstance(payload.get("Mods"), dict):
                raise ValueError("备份文件格式无效")
            backup = self._write_modstate_atomic(payload)
            restored_mods = payload["Mods"]
            for item in self.db.list_vault_items():
                entry = restored_mods.get(item.project_name)
                if not isinstance(entry, dict):
                    continue
                enabled = bool(entry.get("bEnable", False))
                load_order = _coerce_load_order(entry.get("LoadOrder"))
                self.db.update_vault_item_state(item.project_name, enabled=enabled, load_order=load_order)
                if item.kind == VaultItemKind.pak:
                    self._sync_pak_deployment(item.project_name, enabled)
            return BackupRestoreResult(
                filename=name,
                restored_mods=len(restored_mods),
                backup_path=None if backup is None else backup.path,
            )

    def ingest_local_mods(self, project_names: list[str]) -> IngestLocalResult:
        with self._lock:
            ingested: list[str] = []
            skipped = 0
            seen: set[str] = set()
            modstate_mods = self._read_modstate_raw()["Mods"]
            for raw_name in project_names:
                project_name = (raw_name or "").strip()
                if not project_name or project_name in seen:
                    continue
                seen.add(project_name)
                if (
                    project_name in PROTECTED_TEMP_NAMES
                    or _is_temp_remnant(project_name)
                    or project_name in (".", "..")
                    or Path(project_name).name != project_name
                    or "\\" in project_name
                ):
                    skipped += 1
                    continue
                if self.db.get_vault_item_by_project(project_name) is not None:
                    skipped += 1
                    continue
                ingested_now = False
                try:
                    if self._ingest_local_dir(project_name, modstate_mods.get(project_name)):
                        ingested_now = True
                    elif self._ingest_local_pak(project_name, modstate_mods.get(project_name)):
                        ingested_now = True
                except (OSError, ValueError):
                    ingested_now = False
                if ingested_now:
                    ingested.append(project_name)
                else:
                    skipped += 1
            return IngestLocalResult(
                ingested_count=len(ingested),
                skipped_count=skipped,
                ingested_projects=ingested,
            )

    def cleanup_temp_remnants(self) -> TempCleanupResult:
        with self._lock:
            removed: list[str] = []
            failed: list[str] = []
            roots = [self.mods_dir, self.mods_dir / MANAGED_GAME_ID]
            if _is_link(self.mods_dir):
                roots = []
                failed.append(".")
            for root in roots:
                try:
                    if not root.is_dir() or _is_link(root):
                        continue
                    children = sorted(root.iterdir(), key=lambda entry: entry.name)
                except OSError:
                    failed.append(root.relative_to(self.mods_dir).as_posix())
                    continue
                for entry in children:
                    if entry.name in PROTECTED_TEMP_NAMES or not _is_temp_remnant(entry.name):
                        continue
                    relative = entry.relative_to(self.mods_dir).as_posix()
                    try:
                        _remove_temp_path(entry)
                    except OSError:
                        failed.append(relative)
                        continue
                    removed.append(relative)
            for item in self.db.list_vault_items():
                if not _is_temp_remnant(item.project_name):
                    continue
                label = f"vault:{item.project_name}"
                try:
                    self._cleanup_temp_vault_item(item)
                except (OSError, ValueError, sqlite3.Error):
                    failed.append(label)
                else:
                    removed.append(label)
            return TempCleanupResult(removed_count=len(removed), removed=removed, failed=failed)

    def _cleanup_temp_vault_item(self, item: VaultItemRecord) -> None:
        for name in (item.project_name, item.item_id):
            if not _is_safe_path_component(name):
                raise ValueError(f"Invalid vault path component: {name!r}")

        target = self._deploy_target(item)
        targets = [target]
        if item.kind == VaultItemKind.pak:
            targets.append(target.with_name(f"{target.name}.disabled"))
        item_dir = self.vault_dir / item.item_id
        modstate_path = self.modstate_path
        for root in {target.parent, item_dir.parent, self.mods_dir, modstate_path.parent}:
            if _is_link(root):
                raise ValueError(f"Linked cleanup root: {root}")
        if _is_link(modstate_path):
            raise ValueError(f"Linked modstate: {modstate_path}")
        try:
            modstate = json.loads(modstate_path.read_text(encoding="utf-8-sig"))
        except FileNotFoundError:
            modstate = self._empty_modstate()
        else:
            if not isinstance(modstate, dict) or not isinstance(modstate.get("Mods"), dict):
                raise ValueError("Invalid modstate")
        for path in (*targets, item_dir):
            _remove_temp_path(path)
        if item.project_name in modstate["Mods"]:
            del modstate["Mods"][item.project_name]
            self._write_modstate_atomic(modstate)
        self.db.delete_vault_item(item.item_id)

    def _sync_pak_deployment(self, project_name: str, enabled: bool) -> tuple[VaultItemKind, bool | None]:
        item = self.db.get_vault_item_by_project(project_name)
        if item is not None and item.kind == VaultItemKind.pak:
            payload_dir = self.vault_dir / item.item_id / "payload"
            target = self.paks_dir / f"{item.project_name}.pak"
            disabled_target = target.with_name(f"{target.name}.disabled")
            if enabled is True:
                source = self._payload_pak(payload_dir)
                if source is None:
                    source = payload_dir / f"{item.source_filename}.pak"
                if source.is_file():
                    self._atomic_copy_file(source, target)
                stale_disabled = [disabled_target]
                source_name = item.source_filename or ""
                if source_name.lower().endswith(".pak"):
                    stale_disabled.append(self.paks_dir / f"{source_name}.disabled")
                for stale in stale_disabled:
                    if stale.is_file():
                        stale.unlink(missing_ok=True)
                return (VaultItemKind.pak, True)
            candidates = [target]
            if item.source_filename and item.source_filename.lower().endswith(".pak"):
                candidates.append(self.paks_dir / item.source_filename)
            for candidate in candidates:
                if candidate.is_file():
                    candidate.unlink(missing_ok=True)
            return (VaultItemKind.pak, False)
        if item is None:
            active_pak = self.paks_dir / f"{project_name}.pak"
            disabled_pak = self.paks_dir / f"{project_name}.pak.disabled"
            if active_pak.is_file() or disabled_pak.is_file():
                if enabled is False and active_pak.is_file():
                    os.replace(active_pak, disabled_pak)
                    return (VaultItemKind.pak, False)
                if enabled is True and disabled_pak.is_file() and not active_pak.is_file():
                    os.replace(disabled_pak, active_pak)
                    return (VaultItemKind.pak, True)
                return (VaultItemKind.pak, active_pak.is_file())
        return (VaultItemKind.mod_dir, None)

    def _probe_pak_deployment(self, project_name: str) -> tuple[VaultItemKind, bool | None]:
        item = self.db.get_vault_item_by_project(project_name)
        if item is not None and item.kind == VaultItemKind.pak:
            active_pak = self.paks_dir / f"{item.project_name}.pak"
            return (VaultItemKind.pak, active_pak.is_file())
        if item is None:
            active_pak = self.paks_dir / f"{project_name}.pak"
            disabled_pak = self.paks_dir / f"{project_name}.pak.disabled"
            if active_pak.is_file() or disabled_pak.is_file():
                return (VaultItemKind.pak, active_pak.is_file())
        return (VaultItemKind.mod_dir, None)

    def ingest_upload(
        self,
        filename: str,
        content: bytes,
        ugc_id: int | None = None,
        display_name: str | None = None,
        auto_deploy: bool = True,
    ) -> VaultItemRecord:
        source_name = Path(filename or "").name
        suffix = Path(source_name).suffix.lower()
        if suffix not in (".zip", ".pak"):
            raise ValueError("Only .zip and .pak uploads are supported")
        with self._lock:
            staging = Path(tempfile.mkdtemp(dir=self._ensure_vault_root()))
            try:
                staged_file = staging / source_name
                staged_file.write_bytes(content)
                if suffix == ".pak":
                    project_name, kind, payload_root = self._stage_pak(staged_file, staging)
                else:
                    project_name, payload_root = self._stage_zip(staged_file, staging)
                    kind = VaultItemKind.mod_dir
                if _is_temp_remnant(project_name):
                    raise ValueError("临时内容不能备份至安全库")
                existing = self.db.get_vault_item_by_project(project_name)
                item_id = existing.item_id if existing is not None else self._new_item_id(project_name)
                item_dir = self.vault_dir / item_id
                self._install_payload(item_id, kind, staged_file, payload_root, staging)
                size_bytes = _dir_size(item_dir / "payload")
                ingested_at = _now_iso()
                manifest = {
                    "item_id": item_id,
                    "project_name": project_name,
                    "ugc_id": ugc_id if ugc_id is not None else (existing.ugc_id if existing else None),
                    "display_name": display_name or project_name,
                    "source_filename": source_name,
                    "kind": kind.value,
                    "payload": "payload",
                    "original": "original" if suffix == ".zip" else None,
                    "size_bytes": size_bytes,
                    "ingested_at": ingested_at,
                }
                self._write_text_atomic(
                    item_dir / MANIFEST_NAME,
                    json.dumps(manifest, indent=2, ensure_ascii=False),
                )
            finally:
                shutil.rmtree(staging, ignore_errors=True)
            resolved_ugc = manifest["ugc_id"]
            item = VaultItemRecord(
                item_id=item_id,
                project_name=project_name,
                ugc_id=resolved_ugc,
                display_name=manifest["display_name"],
                source_filename=source_name,
                kind=kind,
                enabled=existing.enabled if existing is not None else True,
                load_order=existing.load_order if existing is not None else 0,
                ingested_at=ingested_at,
                size_bytes=size_bytes,
            )
            self.db.upsert_vault_item(item)
            if auto_deploy:
                item = self.deploy_item(item.item_id)
            return item

    def deploy_item(self, item_id: str) -> VaultItemRecord:
        with self._lock:
            item = self.db.get_vault_item(item_id)
            if item is None:
                raise FileNotFoundError(item_id)
            payload_dir = self.vault_dir / item.item_id / "payload"
            if item.kind == VaultItemKind.pak:
                source = self._payload_pak(payload_dir)
                if source is None:
                    raise FileNotFoundError(str(payload_dir))
                target = self.paks_dir / f"{item.project_name}.pak"
                self._atomic_copy_file(source, target)
                self._ensure_modstate_entry(item.project_name, item.enabled, item.load_order)
            else:
                if not payload_dir.is_dir():
                    raise FileNotFoundError(str(payload_dir))
                target = self.mods_dir / item.project_name
                self.mods_dir.mkdir(parents=True, exist_ok=True)
                if not self._link_payload(payload_dir, target):
                    self._copy_payload(payload_dir, target)
                self._ensure_modstate_entry(item.project_name, item.enabled, item.load_order)
            item.deployed = True
            item.deploy_path = str(target)
            return item.model_copy(deep=True)

    def restore_all(self) -> RestoreResult:
        with self._lock:
            items = self.db.list_vault_items()
            restored: list[str] = []
            already_ok = 0
            for item in items:
                if not item.enabled:
                    continue
                target = self._deploy_target(item)
                if _is_healthy_target(item, target):
                    already_ok += 1
                    continue
                try:
                    self.deploy_item(item.item_id)
                except (OSError, ValueError):
                    continue
                restored.append(item.project_name)
            backup = self._sync_modstate_entries(items)
            return RestoreResult(
                restored_count=len(restored),
                already_ok_count=already_ok,
                restored_projects=restored,
                backup_path=None if backup is None else backup.path,
            )

    def rescue_managed_mods(self) -> RescueResult:
        managed_dir = self.mods_dir / MANAGED_GAME_ID
        if not managed_dir.is_dir():
            return RescueResult(rescued_count=0, skipped_count=0, rescued_projects=[])
        rescued: list[str] = []
        skipped = 0
        for entry in sorted(managed_dir.iterdir()):
            if not entry.is_dir() or entry.is_symlink() or entry.name.startswith(TEMP_PREFIX):
                continue
            if _is_temp_remnant(entry.name):
                skipped += 1
                continue
            ugc_id = _leading_ugc_id(entry.name)
            project_name, source_dir = self._rescue_source(entry)
            if _is_temp_remnant(project_name) or self.db.get_vault_item_by_project(project_name) is not None:
                skipped += 1
                continue
            try:
                item_id = self._rescue_item(project_name, source_dir, ugc_id, entry.name)
                self.deploy_item(item_id)
            except (OSError, ValueError):
                skipped += 1
                continue
            rescued.append(project_name)
        return RescueResult(
            rescued_count=len(rescued),
            skipped_count=skipped,
            rescued_projects=rescued,
        )

    def _remove_deployment(self, item: VaultItemRecord) -> None:
        target = self._deploy_target(item)
        targets = [target]
        if item.kind == VaultItemKind.pak:
            source_name = item.source_filename
            if _is_safe_path_component(source_name) and source_name.lower().endswith(".pak"):
                targets.append(target.with_name(source_name))
            targets.extend(path.with_name(f"{path.name}.disabled") for path in tuple(targets))
        item_dir = self.vault_dir / item.item_id
        for path in dict.fromkeys(targets):
            if _is_link(path):
                _remove_path(path)
            elif path.exists() and not _overlaps(path, item_dir):
                _clear_readonly(path)
                _remove_path(path)

    def undeploy_item(self, item_id: str) -> bool:
        with self._lock:
            item = self.db.get_vault_item(item_id)
            if item is None:
                return False
            self._remove_deployment(item)
            data = self._read_modstate_raw()
            mods = data["Mods"]
            entry = mods.get(item.project_name)
            if not isinstance(entry, dict):
                entry = self._default_mod_entry(mods)
                if item.load_order > 0:
                    entry["LoadOrder"] = item.load_order
                mods[item.project_name] = entry
            entry.update(bEnable=False, bEnableOnLobby=False)
            self._write_modstate_atomic(data)
            self.db.update_vault_item_state(item.project_name, enabled=False)
            return True

    def delete_item(self, item_id: str, undeploy: bool = False) -> bool:
        with self._lock:
            item = self.db.get_vault_item(item_id)
            if item is None:
                return False
            if undeploy:
                self._remove_deployment(item)
                data = self._read_modstate_raw()
                if item.project_name in data["Mods"]:
                    del data["Mods"][item.project_name]
                    self._write_modstate_atomic(data)
            item_dir = self.vault_dir / item_id
            if item_dir.exists():
                _clear_readonly(item_dir)
                _remove_path(item_dir)
            return self.db.delete_vault_item(item_id)

    @staticmethod
    def _sanitize_project_name(name: str) -> str:
        cleaned = "".join("_" if char in UNSAFE_NAME_CHARS else char for char in name or "")
        cleaned = "_".join(cleaned.split())
        cleaned = cleaned.strip(" .")
        return cleaned or "UnnamedMod"

    def _safe_extract_zip(self, zip_path: Path, dest_dir: Path) -> None:
        dest_root = dest_dir.resolve()
        with zipfile.ZipFile(zip_path) as archive:
            members = archive.infolist()
            for member in members:
                resolved = (dest_root / member.filename).resolve()
                if resolved != dest_root and dest_root not in resolved.parents:
                    raise ValueError("Invalid archive path")
            for member in members:
                archive.extract(member, dest_root)

    def _detect_extracted_root(self, extract_dir: Path, fallback_name: str) -> tuple[str, Path]:
        top_level = _visible_children(extract_dir)
        directories = [entry for entry in top_level if entry.is_dir()]
        files = [entry for entry in top_level if not entry.is_dir()]
        if len(directories) == 1 and not files:
            directory = directories[0]
            inner = _visible_children(directory)
            package_like = _leading_ugc_id(directory.name) is not None or directory.name.isdigit()
            if (
                package_like
                and len(inner) == 1
                and inner[0].is_dir()
                and any(not child.is_dir() for child in _visible_children(inner[0]))
            ):
                return inner[0].name, inner[0]
            return directory.name, directory
        return self._sanitize_project_name(fallback_name), extract_dir

    def _empty_modstate(self) -> dict:
        return {"SchemaVersion": 1, "GameVersion": "", "Mods": {}}

    def _default_mod_entry(self, mods: dict) -> dict:
        return {
            "bEnable": True,
            "bEnableOnLobby": False,
            "LoadOrder": _next_load_order(mods),
            "ValidatedGameVersion": "",
            "ValidatedModVersion": "",
            "ValidationError": "",
            "InspectedHash": 0,
            "LastSeen": _now_iso(),
        }

    def _prune_backups(self) -> None:
        records = self.list_backups()
        for stale in records[MAX_BACKUPS:]:
            try:
                Path(stale.path).unlink(missing_ok=True)
            except OSError:
                continue

    def _ensure_vault_root(self) -> Path:
        root = self.vault_dir
        root.mkdir(parents=True, exist_ok=True)
        return root

    def _new_item_id(self, project_name: str) -> str:
        while True:
            candidate = f"{project_name}_{uuid.uuid4().hex[:8]}"
            if not (self.vault_dir / candidate).exists() and self.db.get_vault_item(candidate) is None:
                return candidate

    def _stage_pak(self, staged_file: Path, staging: Path) -> tuple[str, VaultItemKind, Path]:
        project_name = self._sanitize_project_name(staged_file.stem)
        payload_root = staging / "payload"
        payload_root.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(staged_file, payload_root / f"{project_name}.pak")
        return project_name, VaultItemKind.pak, payload_root

    def _stage_zip(self, staged_file: Path, staging: Path) -> tuple[str, Path]:
        extract_dir = staging / "_extract"
        extract_dir.mkdir(parents=True, exist_ok=True)
        self._safe_extract_zip(staged_file, extract_dir)
        return self._detect_extracted_root(extract_dir, staged_file.stem)

    def _install_payload(
        self,
        item_id: str,
        kind: VaultItemKind,
        staged_file: Path,
        payload_root: Path,
        staging: Path,
    ) -> None:
        item_dir = self.vault_dir / item_id
        item_dir.mkdir(parents=True, exist_ok=True)
        if kind == VaultItemKind.pak:
            payload_temp = item_dir / f"{TEMP_PREFIX}payload_{uuid.uuid4().hex}"
            shutil.copytree(payload_root, payload_temp)
            _commit_dir(payload_temp, item_dir / "payload", staging)
            return
        original_dir = item_dir / "original"
        original_dir.mkdir(parents=True, exist_ok=True)
        for stale in original_dir.glob(f"{TEMP_PREFIX}*"):
            _remove_path(stale)
        original_temp = original_dir / f"{TEMP_PREFIX}{uuid.uuid4().hex}_{staged_file.name}"
        shutil.copyfile(staged_file, original_temp)
        os.replace(original_temp, original_dir / staged_file.name)
        payload_temp = item_dir / f"{TEMP_PREFIX}payload_{uuid.uuid4().hex}"
        shutil.copytree(payload_root, payload_temp)
        _commit_dir(payload_temp, item_dir / "payload", staging)

    def _payload_pak(self, payload_dir: Path) -> Path | None:
        if not payload_dir.is_dir():
            return None
        candidates = sorted(
            (entry for entry in payload_dir.iterdir() if entry.is_file() and entry.suffix.lower() == ".pak"),
            key=lambda entry: entry.name,
        )
        return candidates[0] if candidates else None

    def _atomic_copy_file(self, source: Path, target: Path) -> None:
        target.parent.mkdir(parents=True, exist_ok=True)
        handle, temp_name = tempfile.mkstemp(dir=target.parent, prefix=TEMP_PREFIX, suffix=".tmp")
        os.close(handle)
        temp_path = Path(temp_name)
        try:
            shutil.copyfile(source, temp_path)
            os.replace(temp_path, target)
        except BaseException:
            temp_path.unlink(missing_ok=True)
            raise

    def _link_payload(self, payload_dir: Path, target: Path) -> bool:
        if self.settings.deploy_mode != DeployMode.junction or os.name != "nt":
            return False
        if _link_target(target) == payload_dir.resolve():
            return True
        try:
            if _link_target(target) is not None or target.exists():
                _remove_path(target)
            completed = subprocess.run(
                ["cmd", "/c", "mklink", "/J", str(target), str(payload_dir)],
                check=False,
                capture_output=True,
            )
        except (OSError, subprocess.SubprocessError):
            return False
        if completed.returncode != 0:
            _remove_path(target)
            return False
        return True

    def _copy_payload(self, payload_dir: Path, target: Path) -> None:
        target.parent.mkdir(parents=True, exist_ok=True)
        temp_dir = target.parent / f"{TEMP_PREFIX}{target.name}_{uuid.uuid4().hex}"
        try:
            shutil.copytree(payload_dir, temp_dir)
            _commit_dir(temp_dir, target, None)
        except BaseException:
            if temp_dir.exists():
                _remove_path(temp_dir)
            raise

    def _ensure_modstate_entry(self, project_name: str, enabled: bool, load_order: int) -> None:
        data = self._read_modstate_raw()
        mods = data["Mods"]
        entry = mods.get(project_name)
        if isinstance(entry, dict):
            return
        mods[project_name] = self._default_mod_entry(mods)
        mods[project_name]["bEnable"] = bool(enabled)
        if load_order > 0:
            mods[project_name]["LoadOrder"] = int(load_order)
        self._write_modstate_atomic(data)

    def _sync_modstate_entries(self, items: list[VaultItemRecord]) -> BackupRecord | None:
        data = self._read_modstate_raw()
        mods = data["Mods"]
        changed = False
        for item in items:
            if item.kind != VaultItemKind.mod_dir or item.project_name in mods:
                continue
            mods[item.project_name] = self._default_mod_entry(mods)
            if item.load_order > 0:
                mods[item.project_name]["LoadOrder"] = int(item.load_order)
            changed = True
        if not changed:
            return None
        return self._write_modstate_atomic(data)

    def _deploy_target(self, item: VaultItemRecord) -> Path:
        if item.kind == VaultItemKind.pak:
            return self.paks_dir / f"{item.project_name}.pak"
        return self.mods_dir / item.project_name

    def _rescue_source(self, entry: Path) -> tuple[str, Path]:
        children = _visible_children(entry)
        directories = [child for child in children if child.is_dir()]
        files = [child for child in children if not child.is_dir()]
        if len(directories) == 1 and not files:
            return self._sanitize_project_name(directories[0].name), directories[0]
        return self._sanitize_project_name(entry.name), entry

    def _rescue_item(self, project_name: str, source_dir: Path, ugc_id: int | None, source_name: str) -> str:
        item_id = self._new_item_id(project_name)
        item_dir = self.vault_dir / item_id
        item_dir.mkdir(parents=True, exist_ok=True)
        payload_temp = item_dir / f"{TEMP_PREFIX}payload_{uuid.uuid4().hex}"
        shutil.copytree(source_dir, payload_temp)
        _commit_dir(payload_temp, item_dir / "payload", None)
        size_bytes = _dir_size(item_dir / "payload")
        ingested_at = _now_iso()
        manifest = {
            "item_id": item_id,
            "project_name": project_name,
            "ugc_id": ugc_id,
            "display_name": project_name,
            "source_filename": source_name,
            "kind": VaultItemKind.mod_dir.value,
            "payload": "payload",
            "original": None,
            "size_bytes": size_bytes,
            "ingested_at": ingested_at,
        }
        self._write_text_atomic(item_dir / MANIFEST_NAME, json.dumps(manifest, indent=2, ensure_ascii=False))
        self.db.upsert_vault_item(
            VaultItemRecord(
                item_id=item_id,
                project_name=project_name,
                ugc_id=ugc_id,
                display_name=project_name,
                source_filename=source_name,
                kind=VaultItemKind.mod_dir,
                enabled=True,
                load_order=0,
                ingested_at=ingested_at,
                size_bytes=size_bytes,
            )
        )
        return item_id

    def _ingest_local_dir(self, project_name: str, state_entry: object) -> bool:
        source_dir = self.mods_dir / project_name
        if not source_dir.is_dir() or source_dir.is_symlink() or _link_target(source_dir) is not None:
            return False
        entry = state_entry if isinstance(state_entry, dict) else None
        enabled = bool(entry.get("bEnable", True)) if entry is not None else True
        load_order = _coerce_load_order(entry.get("LoadOrder")) if entry is not None else 0
        item_id = self._new_item_id(project_name)
        item_dir = self.vault_dir / item_id
        item_dir.mkdir(parents=True, exist_ok=True)
        payload_temp = item_dir / f"{TEMP_PREFIX}payload_{uuid.uuid4().hex}"
        try:
            shutil.copytree(source_dir, payload_temp)
            _commit_dir(payload_temp, item_dir / "payload", None)
        except BaseException:
            if payload_temp.exists():
                _remove_path(payload_temp)
            raise
        size_bytes = _dir_size(item_dir / "payload")
        ingested_at = _now_iso()
        manifest = {
            "item_id": item_id,
            "project_name": project_name,
            "ugc_id": _leading_ugc_id(project_name),
            "display_name": project_name,
            "source_filename": project_name,
            "kind": VaultItemKind.mod_dir.value,
            "payload": "payload",
            "original": None,
            "size_bytes": size_bytes,
            "ingested_at": ingested_at,
        }
        self._write_text_atomic(item_dir / MANIFEST_NAME, json.dumps(manifest, indent=2, ensure_ascii=False))
        self.db.upsert_vault_item(
            VaultItemRecord(
                item_id=item_id,
                project_name=project_name,
                ugc_id=manifest["ugc_id"],
                display_name=project_name,
                source_filename=project_name,
                kind=VaultItemKind.mod_dir,
                enabled=enabled,
                load_order=load_order,
                ingested_at=ingested_at,
                size_bytes=size_bytes,
            )
        )
        return True

    def _ingest_local_pak(self, project_name: str, state_entry: object) -> bool:
        active_pak = self.paks_dir / f"{project_name}.pak"
        disabled_pak = self.paks_dir / f"{project_name}.pak.disabled"
        source = active_pak if active_pak.is_file() else disabled_pak
        if not source.is_file():
            return False
        enabled = active_pak.is_file()
        entry = state_entry if isinstance(state_entry, dict) else None
        if entry is None:
            load_order = 0
        else:
            enabled = bool(entry.get("bEnable", enabled))
            load_order = _coerce_load_order(entry.get("LoadOrder"))
        item_id = self._new_item_id(project_name)
        item_dir = self.vault_dir / item_id
        payload_dir = item_dir / "payload"
        payload_dir.mkdir(parents=True, exist_ok=True)
        pak_name = f"{project_name}.pak"
        self._atomic_copy_file(source, payload_dir / pak_name)
        size_bytes = _dir_size(payload_dir)
        ingested_at = _now_iso()
        manifest = {
            "item_id": item_id,
            "project_name": project_name,
            "ugc_id": _leading_ugc_id(project_name),
            "display_name": project_name,
            "source_filename": pak_name,
            "kind": VaultItemKind.pak.value,
            "payload": "payload",
            "original": None,
            "size_bytes": size_bytes,
            "ingested_at": ingested_at,
        }
        self._write_text_atomic(item_dir / MANIFEST_NAME, json.dumps(manifest, indent=2, ensure_ascii=False))
        self.db.upsert_vault_item(
            VaultItemRecord(
                item_id=item_id,
                project_name=project_name,
                ugc_id=manifest["ugc_id"],
                display_name=project_name,
                source_filename=pak_name,
                kind=VaultItemKind.pak,
                enabled=enabled,
                load_order=load_order,
                ingested_at=ingested_at,
                size_bytes=size_bytes,
            )
        )
        return True

    @staticmethod
    def _write_bytes_atomic(target: Path, payload: bytes) -> None:
        target.parent.mkdir(parents=True, exist_ok=True)
        handle, temp_name = tempfile.mkstemp(dir=target.parent, prefix=TEMP_PREFIX, suffix=".tmp")
        temp_path = Path(temp_name)
        try:
            with os.fdopen(handle, "wb") as stream:
                stream.write(payload)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temp_path, target)
        except BaseException:
            temp_path.unlink(missing_ok=True)
            raise

    @staticmethod
    def _write_text_atomic(target: Path, payload: str) -> None:
        VaultManager._write_bytes_atomic(target, payload.encode("utf-8"))


def _now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def _timestamp_from_name(stem: str) -> str | None:
    if not stem.startswith("modstate_"):
        return None
    raw = stem[len("modstate_") :]
    candidates = [raw]
    if raw.count("_") > 2:
        candidates.append(raw.rsplit("_", 1)[0])
    for candidate in candidates:
        try:
            parsed = datetime.strptime(candidate, BACKUP_NAME_FORMAT)
        except ValueError:
            continue
        return parsed.replace(tzinfo=UTC).isoformat(timespec="seconds")
    return None


def _next_load_order(mods: dict) -> int:
    highest = 0
    for entry in mods.values():
        if not isinstance(entry, dict):
            continue
        try:
            highest = max(highest, int(entry.get("LoadOrder", 0) or 0))
        except (TypeError, ValueError):
            continue
    return highest + 1


def _leading_ugc_id(name: str) -> int | None:
    head, separator, _ = name.partition("_")
    if not separator or not head.isdigit():
        return None
    return int(head)


def _coerce_load_order(value: object) -> int:
    try:
        return int(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return 0


def _is_temp_remnant(name: str) -> bool:
    lowered = name.lower()
    if not lowered:
        return False
    if lowered.endswith(".temp") or lowered.endswith(".tmp"):
        return True
    return lowered.strip(".") in ("temp", "tmp")


def _is_safe_path_component(name: str) -> bool:
    if not name or name != name.rstrip(" .") or any(
        char in UNSAFE_NAME_CHARS or ord(char) < 32 for char in name
    ):
        return False
    is_reserved = getattr(ntpath, "isreserved", None)
    if is_reserved is not None:
        return not is_reserved(name)
    return not PureWindowsPath(name).is_reserved()


def _visible_children(directory: Path) -> list[Path]:
    try:
        entries = list(directory.iterdir())
    except OSError:
        return []
    return sorted(
        (
            entry
            for entry in entries
            if entry.name not in IGNORED_TOP_LEVEL_DIRS
            and not entry.name.startswith(TEMP_PREFIX)
            and not entry.name.startswith("._")
        ),
        key=lambda entry: entry.name,
    )


def _dir_size(directory: Path) -> int:
    if not directory.is_dir():
        return 0
    total = 0
    for root, _, files in os.walk(directory):
        for name in files:
            try:
                total += (Path(root) / name).stat().st_size
            except OSError:
                continue
    return total


def _is_link(path: Path) -> bool:
    return path.is_symlink() or (os.name == "nt" and path.is_junction())


def _link_target(path: Path) -> Path | None:
    try:
        if not _is_link(path):
            return None
    except OSError:
        return None
    try:
        return Path(os.readlink(path))
    except OSError:
        return Path("")


def _clear_readonly(path: Path) -> None:
    if _is_link(path) or not path.exists():
        return
    try:
        path.chmod(0o777)
    except OSError:
        pass
    if path.is_dir():
        for root, dirs, files in os.walk(path):
            dirs[:] = [name for name in dirs if not _is_link(Path(root) / name)]
            for name in dirs + files:
                child = Path(root) / name
                try:
                    if not _is_link(child):
                        child.chmod(0o777)
                except OSError:
                    continue


def _remove_path(path: Path) -> None:
    if path.is_symlink():
        path.unlink(missing_ok=True)
    elif os.name == "nt" and path.is_junction():
        try:
            os.rmdir(path)
        except OSError:
            path.unlink(missing_ok=True)
    elif path.is_dir():
        shutil.rmtree(path, onexc=_retry_readonly_removal)
    else:
        path.unlink(missing_ok=True)


def _retry_readonly_removal(operation, path: str, error: BaseException) -> None:
    if not isinstance(error, PermissionError) or _is_link(Path(path)):
        raise error
    os.chmod(path, 0o777)
    operation(path)


def _remove_temp_path(path: Path) -> None:
    _clear_readonly(path)
    _remove_path(path)
    if path.exists() or _is_link(path):
        raise OSError(f"Temporary path still exists: {path}")


def _overlaps(path: Path, other: Path) -> bool:
    try:
        resolved_path = path.resolve()
        resolved_other = other.resolve()
    except OSError:
        return False
    target = _link_target(path)
    if target is not None:
        try:
            resolved_path = target.resolve()
        except OSError:
            return True
    return (
        resolved_path == resolved_other
        or resolved_other in resolved_path.parents
        or resolved_path in resolved_other.parents
    )


def _commit_dir(source: Path, target: Path, staging: Path | None) -> None:
    for stale in target.parent.glob(f"{TEMP_PREFIX}discard_*"):
        _remove_path(stale)
    if target.exists() or _link_target(target) is not None:
        discard = Path(tempfile.mkdtemp(dir=(staging or target.parent), prefix=f"{TEMP_PREFIX}discard_"))
        os.replace(target, discard / "old")
        os.replace(source, target)
        _remove_path(discard)
        return
    os.replace(source, target)


def _is_healthy_target(item: VaultItemRecord, target: Path) -> bool:
    if item.kind == VaultItemKind.pak:
        return target.is_file()
    if not target.is_dir():
        return False
    try:
        return next(iter(target.iterdir()), None) is not None
    except OSError:
        return False


__all__ = ["VaultManager"]
