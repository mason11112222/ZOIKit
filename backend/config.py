from __future__ import annotations

import json
import os
import tempfile
from dataclasses import dataclass
from pathlib import Path

from pydantic import ValidationError

from backend.models import AppSettings, SettingsPublic, SettingsUpdate


@dataclass(frozen=True)
class RuntimePaths:
    root_dir: Path
    data_dir: Path
    settings_path: Path
    db_path: Path
    backups_dir: Path
    default_vault_dir: Path


def default_runtime_paths(root_dir: Path | None = None) -> RuntimePaths:
    if root_dir is not None:
        root = Path(root_dir).resolve()
    else:
        env_data_dir = os.environ.get("ZOIKIT_DATA_DIR", "").strip()
        if env_data_dir:
            root = Path(env_data_dir).expanduser().resolve()
        else:
            root = Path(__file__).resolve().parent.parent
    data_dir = root / "data"
    return RuntimePaths(
        root_dir=root,
        data_dir=data_dir,
        settings_path=data_dir / "settings.json",
        db_path=data_dir / "cache.sqlite3",
        backups_dir=data_dir / "backups",
        default_vault_dir=root / "vault",
    )


def resolve_frontend_dist(paths: RuntimePaths) -> Path | None:
    env_dist = os.environ.get("ZOIKIT_FRONTEND_DIST", "").strip()
    candidates: list[Path] = []
    if env_dist:
        candidates.append(Path(env_dist).expanduser().resolve())
    candidates.append(Path(paths.root_dir) / "frontend" / "dist")
    for candidate in candidates:
        try:
            if candidate.is_dir():
                return candidate
        except OSError:
            continue
    return None


def load_settings(paths: RuntimePaths) -> AppSettings:
    try:
        raw = paths.settings_path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        return AppSettings()
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError:
        return AppSettings()
    if not isinstance(payload, dict):
        return AppSettings()
    try:
        return AppSettings.model_validate(payload)
    except ValidationError:
        return AppSettings()


def save_settings(paths: RuntimePaths, settings: AppSettings) -> AppSettings:
    paths.data_dir.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(settings.model_dump(mode="json"), indent=2, ensure_ascii=False)
    handle, temp_name = tempfile.mkstemp(
        dir=paths.data_dir,
        prefix="settings.",
        suffix=".tmp",
    )
    temp_path = Path(temp_name)
    try:
        with os.fdopen(handle, "w", encoding="utf-8", newline="\n") as stream:
            stream.write(payload)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp_path, paths.settings_path)
    except BaseException:
        temp_path.unlink(missing_ok=True)
        raise
    return settings


def update_settings(paths: RuntimePaths, patch: SettingsUpdate) -> AppSettings:
    current = load_settings(paths)
    changes = {name: value for name, value in patch.model_dump(exclude_unset=True).items() if value is not None}
    updated = AppSettings.model_validate({**current.model_dump(), **changes})
    return save_settings(paths, updated)


def resolve_vault_dir(paths: RuntimePaths, settings: AppSettings) -> Path:
    if settings.vault_dir.strip():
        return Path(settings.vault_dir)
    return paths.default_vault_dir


def resolve_downloads_dir(settings: AppSettings) -> Path:
    if settings.downloads_dir.strip():
        return Path(settings.downloads_dir)
    return Path.home() / "Downloads"


def mask_api_key(api_key: str) -> str:
    key = api_key.strip()
    if not key:
        return ""
    if len(key) <= 8:
        return "..." + key[-4:]
    return f"{key[:4]}...{key[-4:]}"


def to_public_settings(paths: RuntimePaths, settings: AppSettings) -> SettingsPublic:
    configured = bool(settings.cf_api_key.strip())
    return SettingsPublic(
        inzoi_docs=settings.inzoi_docs,
        cfcore_dir=settings.cfcore_dir,
        paks_mods_dir=settings.paks_mods_dir,
        vault_dir=settings.vault_dir,
        deploy_mode=settings.deploy_mode,
        main_save_id=settings.main_save_id,
        cf_api_key_configured=configured,
        cf_api_key_masked=mask_api_key(settings.cf_api_key) if configured else "",
        resolved_vault_dir=str(resolve_vault_dir(paths, settings)),
        downloads_dir=settings.downloads_dir,
        resolved_downloads_dir=str(resolve_downloads_dir(settings)),
        watcher_enabled=settings.watcher_enabled,
        active_profile_id=settings.active_profile_id,
        game_executable=settings.game_executable,
        download_concurrency=settings.download_concurrency,
        prelaunch_check_enabled=settings.prelaunch_check_enabled,
        lock_writes_when_running=settings.lock_writes_when_running,
    )
