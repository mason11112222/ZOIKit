from __future__ import annotations

from enum import StrEnum

from pydantic import BaseModel, Field


class ModPresence(StrEnum):
    vault_deployed = "vault_deployed"
    vault_only = "vault_only"
    unmanaged_only = "unmanaged_only"
    managed_at_risk = "managed_at_risk"
    missing = "missing"


class PresetHealth(StrEnum):
    complete = "complete"
    deferred = "deferred"
    missing_mods = "missing_mods"
    missing_assets = "missing_assets"


class DeployMode(StrEnum):
    copy = "copy"
    junction = "junction"


class VaultItemKind(StrEnum):
    mod_dir = "mod_dir"
    pak = "pak"


class CompatStatus(StrEnum):
    ok = "ok"
    game_mismatch = "game_mismatch"
    validation_error = "validation_error"
    unknown = "unknown"


class DownloadTaskState(StrEnum):
    queued = "queued"
    downloading = "downloading"
    ingesting = "ingesting"
    completed = "completed"
    failed = "failed"
    skipped = "skipped"


class AppSettings(BaseModel):
    inzoi_docs: str = r"C:\Users\ZMS\Documents\inZOI"
    cfcore_dir: str = r"C:\Users\ZMS\AppData\Local\inZOI\User_data\88849"
    paks_mods_dir: str = r"E:\SteamLibrary\steamapps\common\inZOI\BlueClient\Content\Paks\~mods"
    vault_dir: str = ""
    deploy_mode: DeployMode = DeployMode.copy
    cf_api_key: str = ""
    main_save_id: str = "20261203-094305"
    downloads_dir: str = ""
    watcher_enabled: bool = False
    active_profile_id: str = ""


class SettingsUpdate(BaseModel):
    inzoi_docs: str | None = None
    cfcore_dir: str | None = None
    paks_mods_dir: str | None = None
    vault_dir: str | None = None
    deploy_mode: DeployMode | None = None
    cf_api_key: str | None = None
    main_save_id: str | None = None
    downloads_dir: str | None = None
    watcher_enabled: bool | None = None
    active_profile_id: str | None = None


class SettingsPublic(BaseModel):
    inzoi_docs: str
    cfcore_dir: str
    paks_mods_dir: str
    vault_dir: str
    deploy_mode: DeployMode
    main_save_id: str
    cf_api_key_configured: bool
    cf_api_key_masked: str
    resolved_vault_dir: str
    downloads_dir: str = ""
    resolved_downloads_dir: str = ""
    watcher_enabled: bool = False
    active_profile_id: str = ""


class CurseForgeMeta(BaseModel):
    ugc_id: int
    name: str
    author: str = ""
    thumbnail_url: str | None = None
    website_url: str
    latest_file_id: int | None = None
    latest_file_name: str | None = None
    latest_file_date: str | None = None
    download_url: str | None = None
    allow_mod_distribution: bool | None = None
    dependencies: list[int] = Field(default_factory=list)
    source: str = "fallback"
    fetched_at: str = ""


class GhostLibraryEntry(BaseModel):
    mod_id: int | None = None
    name: str
    status: str
    folder: str = ""


class SaveModEntry(BaseModel):
    key: str
    ugc_id: int | None = None
    project_name: str
    friendly_name: str
    version: str = ""
    presence: ModPresence
    enabled: bool = False
    load_order: int = 0
    cf_url: str | None = None
    compat_status: CompatStatus = CompatStatus.unknown
    validated_game_version: str = ""
    validation_error: str = ""


class SaveRecord(BaseModel):
    save_id: str
    is_autosave: bool = False
    is_main: bool = False
    mod_count: int = 0
    installed_count: int = 0
    missing_count: int = 0
    mods: list[SaveModEntry] = Field(default_factory=list)


class PresetRecord(BaseModel):
    preset_key: str
    preset_id: str
    category: str
    is_deferred: bool = False
    title: str
    author: str = ""
    has_thumbnail: bool = False
    thumbnail_url: str | None = None
    health: PresetHealth
    mod_ids: list[int] = Field(default_factory=list)
    missing_mod_ids: list[int] = Field(default_factory=list)
    texture_deps: list[str] = Field(default_factory=list)
    missing_textures: list[str] = Field(default_factory=list)
    printer3d_deps: list[str] = Field(default_factory=list)
    missing_3d: list[str] = Field(default_factory=list)


class ModRecord(BaseModel):
    key: str
    ugc_id: int | None = None
    project_name: str | None = None
    name: str
    author: str = ""
    thumbnail_url: str | None = None
    cf_url: str | None = None
    allow_mod_distribution: bool | None = None
    latest_file_name: str | None = None
    version: str | None = None
    presence: ModPresence
    vault_item_id: str | None = None
    disk_path: str | None = None
    enabled: bool = False
    load_order: int = 0
    in_main_save: bool = False
    save_refs: list[str] = Field(default_factory=list)
    preset_refs: list[str] = Field(default_factory=list)
    preset_ref_count: int = 0
    cf_dependencies: list[int] = Field(default_factory=list)
    cfcore_status: str | None = None
    download_url: str | None = None
    compat_status: CompatStatus = CompatStatus.unknown
    validated_game_version: str = ""
    validated_mod_version: str = ""
    validation_error: str = ""


class VaultItemRecord(BaseModel):
    item_id: str
    project_name: str
    ugc_id: int | None = None
    display_name: str
    source_filename: str = ""
    kind: VaultItemKind = VaultItemKind.mod_dir
    deployed: bool = False
    deploy_path: str | None = None
    enabled: bool = True
    load_order: int = 0
    ingested_at: str = ""
    size_bytes: int = 0
    save_refs: list[str] = Field(default_factory=list)
    preset_refs: list[str] = Field(default_factory=list)
    compat_status: CompatStatus = CompatStatus.unknown
    validated_game_version: str = ""
    validation_error: str = ""


class PathsStatus(BaseModel):
    inzoi_docs: str
    cfcore_dir: str
    paks_mods_dir: str
    vault_dir: str
    docs_exists: bool
    cfcore_exists: bool
    paks_exists: bool


class HealthSummary(BaseModel):
    vault_total: int = 0
    vault_deployed: int = 0
    vault_drift_count: int = 0
    managed_at_risk_count: int = 0
    main_save_id: str | None = None
    main_save_total_mods: int = 0
    main_save_installed_mods: int = 0
    total_unique_cf_mods: int = 0
    missing_cf_mods: int = 0
    total_presets: int = 0
    complete_presets: int = 0
    deferred_presets: int = 0
    missing_textures_count: int = 0
    missing_3d_count: int = 0
    ghost_library_entries: list[GhostLibraryEntry] = Field(default_factory=list)
    temp_remnants: list[str] = Field(default_factory=list)
    cf_api_key_configured: bool = False
    game_version: str = ""
    compat_warning_count: int = 0
    orphan_vault_count: int = 0
    direct_downloadable_missing_count: int = 0


class ScanSnapshot(BaseModel):
    scanned_at: str
    paths: PathsStatus
    health: HealthSummary
    saves: list[SaveRecord]
    presets: list[PresetRecord]
    mods: list[ModRecord]
    vault_items: list[VaultItemRecord]


class ModStatePatch(BaseModel):
    enabled: bool | None = None
    load_order: int | None = None


class BackupRecord(BaseModel):
    filename: str
    path: str
    created_at: str
    size_bytes: int


class RestoreResult(BaseModel):
    restored_count: int
    already_ok_count: int
    restored_projects: list[str]
    backup_path: str | None = None


class RescueResult(BaseModel):
    rescued_count: int
    skipped_count: int
    rescued_projects: list[str]


class CurseForgeSyncRequest(BaseModel):
    mod_ids: list[int] | None = None
    force_refresh: bool = False


class CurseForgeSyncResult(BaseModel):
    requested: int
    fetched_from_api: int
    used_fallback: int
    api_key_configured: bool
    error: str | None = None


class DownloadItemStatus(BaseModel):
    ugc_id: int
    name: str
    status: DownloadTaskState
    filename: str = ""
    bytes_downloaded: int = 0
    total_bytes: int | None = None
    error: str | None = None
    vault_item_id: str | None = None


class DownloadBatchStatus(BaseModel):
    batch_id: str
    running: bool
    total: int
    completed: int
    failed: int
    skipped: int
    started_at: str
    finished_at: str | None = None
    items: list[DownloadItemStatus] = Field(default_factory=list)


class DownloadStatusResponse(BaseModel):
    running: bool = False
    batch: DownloadBatchStatus | None = None


class DownloadStartRequest(BaseModel):
    mod_ids: list[int] | None = None
    concurrency: int = Field(default=4, ge=1, le=8)


class WatcherHintRequest(BaseModel):
    ugc_id: int | None = None
    display_name: str = ""
    filename: str = ""
    project_name: str = ""


class WatcherHintRecord(BaseModel):
    hint_id: str
    ugc_id: int | None = None
    display_name: str = ""
    filename: str = ""
    project_name: str = ""
    created_at: str
    expires_at: str


class WatcherEvent(BaseModel):
    event_id: str
    timestamp: str
    filename: str
    status: str
    ugc_id: int | None = None
    display_name: str = ""
    project_name: str = ""
    vault_item_id: str | None = None
    match_reason: str = ""
    message: str = ""


class WatcherStatus(BaseModel):
    running: bool
    downloads_dir: str
    dir_exists: bool
    poll_interval_sec: float
    active_hints: list[WatcherHintRecord] = Field(default_factory=list)
    recent_events: list[WatcherEvent] = Field(default_factory=list)
    ingested_count: int = 0


class WatcherToggleRequest(BaseModel):
    enabled: bool


class ModProfileRecord(BaseModel):
    profile_id: str
    name: str
    description: str = ""
    game_version: str = ""
    total_mods: int = 0
    enabled_mods: int = 0
    is_active: bool = False
    created_at: str = ""
    updated_at: str = ""


class ProfileCreateRequest(BaseModel):
    name: str
    description: str = ""
    mode: str = "current"


class ProfileApplyResult(BaseModel):
    profile_id: str
    name: str
    applied_mods: int
    enabled_mods: int
    backup_path: str | None = None


class OrphanCleanupRequest(BaseModel):
    item_ids: list[str] | None = None
    undeploy: bool = True
    dry_run: bool = False


class OrphanCleanupResult(BaseModel):
    removed_count: int
    freed_bytes: int
    removed_items: list[str] = Field(default_factory=list)
    skipped_referenced: list[str] = Field(default_factory=list)
    dry_run: bool = False
