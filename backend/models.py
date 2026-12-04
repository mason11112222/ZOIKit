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


class AppSettings(BaseModel):
    inzoi_docs: str = r"C:\Users\ZMS\Documents\inZOI"
    cfcore_dir: str = r"C:\Users\ZMS\AppData\Local\inZOI\User_data\88849"
    paks_mods_dir: str = r"E:\SteamLibrary\steamapps\common\inZOI\BlueClient\Content\Paks\~mods"
    vault_dir: str = ""
    deploy_mode: DeployMode = DeployMode.copy
    cf_api_key: str = ""
    main_save_id: str = "20261203-094305"


class SettingsUpdate(BaseModel):
    inzoi_docs: str | None = None
    cfcore_dir: str | None = None
    paks_mods_dir: str | None = None
    vault_dir: str | None = None
    deploy_mode: DeployMode | None = None
    cf_api_key: str | None = None
    main_save_id: str | None = None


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
