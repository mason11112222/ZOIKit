from __future__ import annotations

import uuid
from collections.abc import Callable
from datetime import UTC, datetime

from backend.config import RuntimePaths, load_settings, update_settings
from backend.db import Database
from backend.models import (
    ModProfileRecord,
    OrphanCleanupRequest,
    OrphanCleanupResult,
    ProfileApplyResult,
    ProfileCreateRequest,
    ProfileDiffResult,
    ScanSnapshot,
    SettingsUpdate,
    VaultItemKind,
)
from backend.vault import VaultManager

SUPPORTED_CREATE_MODES = frozenset({"current", "main_save", "vanilla"})


def now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def _to_int(value: object, default: int = 0) -> int:
    if value is None or isinstance(value, bool):
        return default
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _normalize_entry(entry: object, fallback_enabled: bool = False) -> dict:
    source = entry if isinstance(entry, dict) else {}
    return {
        "bEnable": bool(source.get("bEnable", fallback_enabled)),
        "bEnableOnLobby": bool(source.get("bEnableOnLobby", False)),
        "LoadOrder": _to_int(source.get("LoadOrder"), 0),
    }


class ProfileManager:
    def __init__(self, paths: RuntimePaths, db: Database, get_vault: Callable[[], VaultManager]) -> None:
        self.paths = paths
        self.db = db
        self._get_vault = get_vault

    def list_profiles(self) -> list[ModProfileRecord]:
        active_profile_id = load_settings(self.paths).active_profile_id
        return [self._to_record(row, active_profile_id) for row in self.db.list_profiles()]

    def create_profile(self, req: ProfileCreateRequest, snapshot: ScanSnapshot) -> ModProfileRecord:
        name = req.name.strip()
        if not name:
            raise ValueError("配置集名称不能为空")
        if self.db.get_profile_by_name(name) is not None:
            raise ValueError(f"已存在同名配置集：{name}")
        mode = (req.mode or "current").strip().lower()
        if mode not in SUPPORTED_CREATE_MODES:
            raise ValueError("不支持的创建模式")
        vault = self._get_vault()
        with vault._lock:
            raw = vault._read_modstate_raw()
        game_version = str(raw.get("GameVersion") or "")
        mods_snapshot = self._snapshot_mods(raw)
        if mode == "vanilla":
            for entry in mods_snapshot.values():
                entry["bEnable"] = False
        elif mode == "main_save":
            main_projects = _main_save_projects(snapshot)
            for project_name, entry in mods_snapshot.items():
                entry["bEnable"] = project_name.lower() in main_projects
        profile_id = uuid.uuid4().hex[:12]
        stamp = now_iso()
        description = (req.description or "").strip()
        self.db.upsert_profile(profile_id, name, description, game_version, mods_snapshot, stamp, stamp)
        row = {
            "profile_id": profile_id,
            "name": name,
            "description": description,
            "game_version": game_version,
            "mods": mods_snapshot,
            "created_at": stamp,
            "updated_at": stamp,
        }
        return self._to_record(row, load_settings(self.paths).active_profile_id)

    def capture_profile(self, profile_id: str) -> ModProfileRecord:
        row = self.db.get_profile(profile_id)
        if row is None:
            raise FileNotFoundError(profile_id)
        vault = self._get_vault()
        with vault._lock:
            raw = vault._read_modstate_raw()
        game_version = str(raw.get("GameVersion") or "")
        mods_snapshot = self._snapshot_mods(raw)
        updated_at = now_iso()
        created_at = str(row.get("created_at") or updated_at)
        self.db.upsert_profile(
            profile_id,
            str(row.get("name") or ""),
            str(row.get("description") or ""),
            game_version,
            mods_snapshot,
            created_at,
            updated_at,
        )
        updated = {
            "profile_id": profile_id,
            "name": row.get("name") or "",
            "description": row.get("description") or "",
            "game_version": game_version,
            "mods": mods_snapshot,
            "created_at": created_at,
            "updated_at": updated_at,
        }
        return self._to_record(updated, load_settings(self.paths).active_profile_id)

    def apply_profile(self, profile_id: str) -> ProfileApplyResult:
        row = self.db.get_profile(profile_id)
        if row is None:
            raise FileNotFoundError(profile_id)
        vault = self._get_vault()
        with vault._lock:
            raw = vault._read_modstate_raw()
            raw_mods = raw["Mods"]
            profile_mods: dict = row["mods"]
            for project_name, entry in raw_mods.items():
                if project_name not in profile_mods and isinstance(entry, dict):
                    entry["bEnable"] = False
            for project_name, spec in profile_mods.items():
                if not isinstance(spec, dict):
                    continue
                existing = raw_mods.get(project_name)
                if not isinstance(existing, dict):
                    existing = vault._default_mod_entry(raw_mods)
                    raw_mods[project_name] = existing
                existing["bEnable"] = bool(spec.get("bEnable", False))
                if "bEnableOnLobby" in spec:
                    existing["bEnableOnLobby"] = bool(spec["bEnableOnLobby"])
                if "LoadOrder" in spec:
                    existing["LoadOrder"] = int(spec["LoadOrder"] or 0)
            backup = vault._write_modstate_atomic(raw)
            for item in self.db.list_vault_items():
                entry = raw_mods.get(item.project_name)
                if not isinstance(entry, dict):
                    continue
                self.db.update_vault_item_state(
                    item.project_name,
                    enabled=bool(entry.get("bEnable", False)),
                    load_order=int(entry.get("LoadOrder", 0) or 0),
                )
            for item in self.db.list_vault_items():
                entry = raw_mods.get(item.project_name)
                if item.kind != VaultItemKind.pak or not isinstance(entry, dict):
                    continue
                vault._sync_pak_deployment(item.project_name, bool(entry.get("bEnable", False)))
        update_settings(self.paths, SettingsUpdate(active_profile_id=profile_id))
        enabled_mods = sum(
            1 for entry in raw_mods.values() if isinstance(entry, dict) and bool(entry.get("bEnable", False))
        )
        return ProfileApplyResult(
            profile_id=profile_id,
            name=row["name"],
            applied_mods=len(profile_mods),
            enabled_mods=enabled_mods,
            backup_path=None if backup is None else backup.path,
        )

    def diff_profile(self, profile_id: str) -> ProfileDiffResult:
        row = self.db.get_profile(profile_id)
        if row is None:
            raise FileNotFoundError(profile_id)
        vault = self._get_vault()
        with vault._lock:
            raw = vault._read_modstate_raw()
        raw_mods = raw.get("Mods") if isinstance(raw.get("Mods"), dict) else {}
        current: dict[str, bool] = {}
        for item in self.db.list_vault_items():
            current[item.project_name] = bool(item.enabled)
        for project_name, entry in raw_mods.items():
            if isinstance(project_name, str) and isinstance(entry, dict):
                current[project_name] = bool(entry.get("bEnable", False))
        profile_mods = row.get("mods") or {}
        if not isinstance(profile_mods, dict):
            profile_mods = {}
        to_enable: list[str] = []
        to_disable: list[str] = []
        unchanged_enabled = 0
        unchanged_disabled = 0
        for project_name in set(current) | set(profile_mods):
            cur_enabled = current.get(project_name, False)
            spec = profile_mods.get(project_name)
            target_enabled = bool(spec.get("bEnable", False)) if isinstance(spec, dict) else False
            if cur_enabled and target_enabled:
                unchanged_enabled += 1
            elif not cur_enabled and not target_enabled:
                unchanged_disabled += 1
            elif target_enabled:
                to_enable.append(project_name)
            else:
                to_disable.append(project_name)
        return ProfileDiffResult(
            profile_id=profile_id,
            name=str(row.get("name") or ""),
            to_enable=sorted(to_enable),
            to_disable=sorted(to_disable),
            unchanged_enabled=unchanged_enabled,
            unchanged_disabled=unchanged_disabled,
        )

    def delete_profile(self, profile_id: str) -> bool:
        deleted = self.db.delete_profile(profile_id)
        if deleted and load_settings(self.paths).active_profile_id == profile_id:
            update_settings(self.paths, SettingsUpdate(active_profile_id=""))
        return deleted

    def _to_record(self, row: dict, active_profile_id: str) -> ModProfileRecord:
        mods = row.get("mods") or {}
        if not isinstance(mods, dict):
            mods = {}
        return ModProfileRecord(
            profile_id=str(row.get("profile_id") or ""),
            name=str(row.get("name") or ""),
            description=str(row.get("description") or ""),
            game_version=str(row.get("game_version") or ""),
            total_mods=len(mods),
            enabled_mods=sum(
                1 for entry in mods.values() if isinstance(entry, dict) and bool(entry.get("bEnable", False))
            ),
            is_active=row.get("profile_id") == active_profile_id,
            created_at=str(row.get("created_at") or ""),
            updated_at=str(row.get("updated_at") or ""),
        )

    def _snapshot_mods(self, raw: dict) -> dict[str, dict]:
        snapshot: dict[str, dict] = {}
        raw_mods = raw.get("Mods") if isinstance(raw.get("Mods"), dict) else {}
        for project_name, entry in raw_mods.items():
            if isinstance(project_name, str) and isinstance(entry, dict):
                snapshot[project_name] = _normalize_entry(entry)
        for item in self.db.list_vault_items():
            if item.project_name in snapshot:
                continue
            snapshot[item.project_name] = _normalize_entry(
                {"bEnable": item.enabled, "LoadOrder": item.load_order}
            )
        return snapshot


def _main_save_projects(snapshot: ScanSnapshot) -> set[str]:
    saves = list(snapshot.saves)
    if not saves:
        return set()
    main_save = next((save for save in saves if save.is_main), saves[0])
    return {mod.project_name.lower() for mod in main_save.mods if mod.project_name}

def cleanup_orphan_vault_items(
    vault: VaultManager,
    snapshot: ScanSnapshot,
    req: OrphanCleanupRequest,
) -> OrphanCleanupResult:
    lookup = {item.item_id: item for item in snapshot.vault_items}
    if req.item_ids is not None:
        candidates = []
        seen: set[str] = set()
        for item_id in req.item_ids:
            if item_id in seen or item_id not in lookup:
                continue
            seen.add(item_id)
            candidates.append(lookup[item_id])
    else:
        candidates = [item for item in snapshot.vault_items if not item.save_refs and not item.preset_refs]
    removed_items: list[str] = []
    skipped_referenced: list[str] = []
    freed_bytes = 0
    for item in candidates:
        if item.save_refs or item.preset_refs:
            skipped_referenced.append(item.item_id)
            continue
        if not req.dry_run:
            if req.delete_backup:
                removed = vault.delete_item(item.item_id, undeploy=req.undeploy)
            else:
                removed = vault.undeploy_item(item.item_id)
            if not removed:
                continue
        removed_items.append(item.item_id)
        if req.delete_backup:
            freed_bytes += int(item.size_bytes or 0)
    return OrphanCleanupResult(
        removed_count=len(removed_items),
        freed_bytes=freed_bytes,
        removed_items=removed_items,
        skipped_referenced=skipped_referenced,
        dry_run=req.dry_run,
    )


__all__ = ["ProfileManager", "cleanup_orphan_vault_items"]
