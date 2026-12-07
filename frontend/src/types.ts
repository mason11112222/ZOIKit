export interface CanvasDependencyItem {
  ugc_id: number | null;
  slug?: string | null;
  key: string;
  name: string;
  author: string;
  thumbnail_url: string | null;
  website_url: string;
  presence: ModPresence;
  enabled: boolean;
  project_name: string | null;
  vault_item_id: string | null;
  disk_path: string | null;
  allow_mod_distribution: boolean | null;
  download_url: string | null;
}

export interface CanvasDependencyCheckResponse {
  canvas_id: string | null;
  canvas_url: string | null;
  title: string;
  total: number;
  ready_count: number;
  disabled_count: number;
  vault_only_count: number;
  missing_count: number;
  items: CanvasDependencyItem[];
}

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

export type NavTab =
  | 'overview'
  | 'canvas-community'
  | 'curseforge'
  | 'connect'
  | 'local-mods'
  | 'canvas-presets'
  | 'saves'
  | 'missing'
  | 'profiles'
  | 'backup-repair'
  | 'settings';

export interface HealthResponse {
  status: string;
  version: string;
  game_running: boolean;
}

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
  game_executable: string;
  canvas_sniffer_logging: boolean;
  download_concurrency: number;
  prelaunch_check_enabled: boolean;
  orphan_mod_alerts?: boolean;
  lock_writes_when_running: boolean;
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
  game_executable?: string;
  canvas_sniffer_logging?: boolean;
  download_concurrency?: number;
  prelaunch_check_enabled?: boolean;
  orphan_mod_alerts?: boolean;
  lock_writes_when_running?: boolean;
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
  save_group_id?: string;
  last_modified?: string;
  has_modinfo?: boolean;
  is_autosave: boolean;
  is_main: boolean;
  mod_count: number;
  installed_count: number;
  missing_count: number;
  mods: SaveModEntry[];
}

export interface UpdateCheckResult {
  current_version: string;
  latest_version: string | null;
  has_update: boolean;
  release_name: string;
  release_url: string;
  published_at: string | null;
  release_notes: string;
  checked_at: string;
  error: string | null;
}

export interface PresetPromoteResult {
  promoted_keys: string[];
  failed: Record<string, string>;
  promoted_count: number;
}

export interface DeferredDuplicateCleanupResult {
  deleted_keys: string[];
  failed: Record<string, string>;
  deleted_count: number;
  replaced_count?: number;
}

export interface PresetRecord {
  preset_key: string;
  preset_id: string;
  category: 'appearance' | 'site' | string;
  is_deferred: boolean;
  has_active_duplicate?: boolean;
  can_promote?: boolean;
  title: string;
  author: string;
  unavailable_mod_count?: number;
  unavailable_mod_ids?: number[];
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

export interface CanvasPresetMetaRequest {
  preset_id: string;
  author_name?: string | null;
  unavailable_count?: number | null;
}

export interface CanvasPresetMetaRecord {
  preset_id: string;
  author_name: string;
  unavailable_count: number;
}

export interface PresetBatchDeleteResult {
  deleted_keys: string[];
  failed: Record<string, string>;
  deleted_count: number;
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
  kind: VaultItemKind;
  enable_on_lobby: boolean;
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
  deferred_ready_presets?: number;
  duplicate_deferred_presets?: number;
  missing_textures_count: number;
  missing_3d_count: number;
  ghost_library_entries: GhostLibraryEntry[];
  temp_remnants: string[];
  cf_api_key_configured: boolean;
  game_version: string;
  compat_warning_count: number;
  orphan_vault_count: number;
  direct_downloadable_missing_count: number;
  game_running: boolean;
}

export interface ScanSnapshot {
  scanned_at: string;
  paths: PathsStatus;
  health: HealthSummary;
  saves: SaveRecord[];
  presets: PresetRecord[];
  mods: ModRecord[];
  vault_items: VaultItemRecord[];
  game_running: boolean;
}

export interface ModStateBatchItem {
  project_name: string;
  enabled?: boolean | null;
  load_order?: number | null;
  enable_on_lobby?: boolean | null;
}

export interface ModStateResult {
  project_name: string;
  enabled: boolean;
  load_order: number;
  enable_on_lobby: boolean;
  kind: VaultItemKind;
  deployed: boolean | null;
}

export interface ModStateBatchResult {
  updated_count: number;
  items: ModStateResult[];
  backup_path: string | null;
}

export interface IngestLocalResult {
  ingested_count: number;
  skipped_count: number;
  ingested_projects: string[];
}

export interface BackupRecord {
  filename: string;
  path: string;
  created_at: string;
  size_bytes: number;
}

export interface BackupRestoreResult {
  filename: string;
  restored_mods: number;
  backup_path: string | null;
}

export interface TempCleanupResult {
  removed_count: number;
  removed: string[];
  failed?: string[];
}

export interface PresetDeleteResult {
  preset_key: string;
  preset_id: string;
  deleted: boolean;
  path: string;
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

export interface ProfileDiffResult {
  profile_id: string;
  name: string;
  to_enable: string[];
  to_disable: string[];
  unchanged_enabled: number;
  unchanged_disabled: number;
}

export interface OrphanCleanupRequest {
  delete_backup?: boolean;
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

export interface LaunchGameResult {
  launched: boolean;
  method: string;
  target: string;
  restored_count: number;
  message: string;
}

export interface CurseForgeCategory {
  id: number;
  name: string;
  slug: string;
  class_id: number | null;
  parent_category_id: number | null;
  is_class: boolean;
  icon_url: string | null;
}

export interface CurseForgeCategoriesResponse {
  categories: CurseForgeCategory[];
  api_key_configured: boolean;
  cached: boolean;
  error: string | null;
}

export interface CurseForgeStoreMod {
  ugc_id: number;
  name: string;
  slug: string;
  summary: string;
  author: string;
  thumbnail_url: string | null;
  website_url: string;
  download_count: number;
  date_modified: string;
  date_released: string;
  categories: string[];
  primary_category: string;
  allow_mod_distribution: boolean | null;
  latest_file_id: number | null;
  latest_file_name: string | null;
  latest_file_size: number | null;
  latest_file_date: string | null;
  download_url: string | null;
  game_versions: string[];
  dependencies: number[];
}

export interface CurseForgeSearchResponse {
  items: CurseForgeStoreMod[];
  index: number;
  page_size: number;
  result_count: number;
  total_count: number;
  api_key_configured: boolean;
  cached: boolean;
  error: string | null;
}

export interface CurseForgeModFile {
  file_id: number;
  display_name: string;
  file_name: string;
  file_date: string;
  file_length: number;
  download_url: string | null;
  game_versions: string[];
  dependencies: number[];
  release_type: number;
}

export interface CurseForgeModDetail {
  mod: CurseForgeStoreMod;
  description_html: string;
  files: CurseForgeModFile[];
  screenshots: string[];
  cached: boolean;
  error: string | null;
}

export interface CurseForgeTestResult {
  ok: boolean;
  api_key_configured: boolean;
  categories_count: number;
  message: string;
}
