export type ModPresence =
  | 'vault_deployed'
  | 'vault_only'
  | 'unmanaged_only'
  | 'managed_at_risk'
  | 'missing';

export type PresetHealth = 'complete' | 'deferred' | 'missing_mods' | 'missing_assets';

export type DeployMode = 'copy' | 'junction';

export type VaultItemKind = 'mod_dir' | 'pak';

export type CompatStatus = 'ok' | 'game_mismatch' | 'validation_error' | 'unknown';

export type DownloadTaskState =
  | 'queued'
  | 'downloading'
  | 'ingesting'
  | 'completed'
  | 'failed'
  | 'skipped';

export type ProfileCreateMode = 'current' | 'main_save' | 'vanilla';

export interface SettingsPublic {
  inzoi_docs: string;
  cfcore_dir: string;
  paks_mods_dir: string;
  vault_dir: string;
  resolved_vault_dir: string;
  downloads_dir: string;
  resolved_downloads_dir: string;
  deploy_mode: DeployMode;
  cf_api_key_configured: boolean;
  cf_api_key_masked: string;
  main_save_id: string;
  active_profile_id: string;
  watcher_enabled: boolean;
}

export interface SettingsUpdate {
  inzoi_docs?: string;
  cfcore_dir?: string;
  paks_mods_dir?: string;
  vault_dir?: string;
  downloads_dir?: string;
  deploy_mode?: DeployMode;
  cf_api_key?: string;
  main_save_id?: string;
  active_profile_id?: string;
  watcher_enabled?: boolean;
}

export interface GhostLibraryEntry {
  mod_id: number | null;
  name: string;
  status: string;
  folder: string;
}

export interface SaveModEntry {
  key: string;
  ugc_id: number | null;
  project_name: string;
  friendly_name: string;
  version: string;
  presence: ModPresence;
  enabled: boolean;
  load_order: number;
  cf_url: string | null;
  compat_status: CompatStatus;
  validated_game_version: string;
  validation_error: string;
}

export interface SaveRecord {
  save_id: string;
  is_autosave: boolean;
  is_main: boolean;
  mod_count: number;
  installed_count: number;
  missing_count: number;
  mods: SaveModEntry[];
}

export interface PresetRecord {
  preset_key: string;
  preset_id: string;
  category: 'appearance' | 'site' | string;
  is_deferred: boolean;
  title: string;
  author: string;
  has_thumbnail: boolean;
  thumbnail_url: string | null;
  health: PresetHealth;
  mod_ids: number[];
  missing_mod_ids: number[];
  texture_deps: string[];
  missing_textures: string[];
  printer3d_deps: string[];
  missing_3d: string[];
}

export interface ModRecord {
  key: string;
  ugc_id: number | null;
  project_name: string | null;
  name: string;
  author: string;
  thumbnail_url: string | null;
  cf_url: string | null;
  allow_mod_distribution: boolean | null;
  latest_file_name: string | null;
  version: string | null;
  presence: ModPresence;
  vault_item_id: string | null;
  disk_path: string | null;
  enabled: boolean;
  load_order: number;
  in_main_save: boolean;
  save_refs: string[];
  preset_refs: string[];
  preset_ref_count: number;
  cf_dependencies: number[];
  cfcore_status: string | null;
  download_url: string | null;
  compat_status: CompatStatus;
  validated_game_version: string;
  validated_mod_version: string;
  validation_error: string;
}

export interface VaultItemRecord {
  item_id: string;
  project_name: string;
  ugc_id: number | null;
  display_name: string;
  source_filename: string;
  kind: VaultItemKind;
  deployed: boolean;
  deploy_path: string | null;
  enabled: boolean;
  load_order: number;
  ingested_at: string;
  size_bytes: number;
  save_refs: string[];
  preset_refs: string[];
  compat_status: CompatStatus;
  validated_game_version: string;
  validation_error: string;
}

export interface PathsStatus {
  inzoi_docs: string;
  cfcore_dir: string;
  paks_mods_dir: string;
  vault_dir: string;
  docs_exists: boolean;
  cfcore_exists: boolean;
  paks_exists: boolean;
}

export interface HealthSummary {
  vault_total: number;
  vault_deployed: number;
  vault_drift_count: number;
  managed_at_risk_count: number;
  main_save_id: string | null;
  main_save_total_mods: number;
  main_save_installed_mods: number;
  total_unique_cf_mods: number;
  missing_cf_mods: number;
  total_presets: number;
  complete_presets: number;
  deferred_presets: number;
  missing_textures_count: number;
  missing_3d_count: number;
  ghost_library_entries: GhostLibraryEntry[];
  temp_remnants: string[];
  cf_api_key_configured: boolean;
  game_version: string;
  compat_warning_count: number;
  orphan_vault_count: number;
  direct_downloadable_missing_count: number;
}

export interface ScanSnapshot {
  scanned_at: string;
  paths: PathsStatus;
  health: HealthSummary;
  saves: SaveRecord[];
  presets: PresetRecord[];
  mods: ModRecord[];
  vault_items: VaultItemRecord[];
}

export interface BackupRecord {
  filename: string;
  path: string;
  created_at: string;
  size_bytes: number;
}

export interface RestoreResult {
  restored_count: number;
  already_ok_count: number;
  restored_projects: string[];
  backup_path: string | null;
}

export interface RescueResult {
  rescued_count: number;
  skipped_count: number;
  rescued_projects: string[];
}

export interface CurseForgeSyncResult {
  requested: number;
  fetched_from_api: number;
  used_fallback: number;
  api_key_configured: boolean;
  error: string | null;
}

export interface DownloadItemStatus {
  ugc_id: number;
  name: string;
  status: DownloadTaskState;
  filename: string;
  bytes_downloaded: number;
  total_bytes: number | null;
  error: string | null;
  vault_item_id: string | null;
}

export interface DownloadBatchStatus {
  batch_id: string;
  running: boolean;
  total: number;
  completed: number;
  failed: number;
  skipped: number;
  started_at: string;
  finished_at: string | null;
  items: DownloadItemStatus[];
}

export interface DownloadStatusResponse {
  running: boolean;
  batch: DownloadBatchStatus | null;
}

export interface WatcherHintRequest {
  ugc_id?: number | null;
  display_name?: string;
  filename?: string;
  project_name?: string;
}

export interface WatcherHintRecord {
  hint_id: string;
  ugc_id: number | null;
  display_name: string;
  filename: string;
  project_name: string;
  created_at: string;
  expires_at: string;
}

export interface WatcherEvent {
  event_id: string;
  timestamp: string;
  filename: string;
  status: 'ingested' | 'ignored' | 'error' | string;
  ugc_id: number | null;
  display_name: string;
  project_name: string;
  vault_item_id: string | null;
  match_reason: string;
  message: string;
}

export interface WatcherStatus {
  running: boolean;
  downloads_dir: string;
  dir_exists: boolean;
  poll_interval_sec: number;
  active_hints: WatcherHintRecord[];
  recent_events: WatcherEvent[];
  ingested_count: number;
}

export interface ModProfileRecord {
  profile_id: string;
  name: string;
  description: string;
  game_version: string;
  total_mods: number;
  enabled_mods: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ProfileCreateRequest {
  name: string;
  description?: string;
  mode?: ProfileCreateMode;
}

export interface ProfileApplyResult {
  profile_id: string;
  name: string;
  applied_mods: number;
  enabled_mods: number;
  backup_path: string | null;
}

export interface OrphanCleanupRequest {
  item_ids?: string[] | null;
  undeploy?: boolean;
  dry_run?: boolean;
}

export interface OrphanCleanupResult {
  removed_count: number;
  freed_bytes: number;
  removed_items: string[];
  skipped_referenced: string[];
  dry_run: boolean;
}
