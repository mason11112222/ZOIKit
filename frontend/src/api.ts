import type { CanvasSniffedState } from './desktop';
import type {
  BackupRecord,
  BackupRestoreResult,
  CanvasDependencyCheckResponse,
  CanvasPresetMetaRecord,
  CanvasPresetMetaRequest,
  CurseForgeCategoriesResponse,
  CurseForgeModDetail,
  CurseForgeSearchResponse,
  CurseForgeSyncResult,
  CurseForgeTestResult,
  DownloadBatchStatus,
  DownloadStatusResponse,
  HealthResponse,
  IngestLocalResult,
  LaunchGameResult,
  ModProfileRecord,
  ModStateBatchItem,
  ModStateBatchResult,
  OrphanCleanupRequest,
  OrphanCleanupResult,
  ProfileApplyResult,
  ProfileCreateRequest,
  ProfileDiffResult,
  RescueResult,
  RestoreResult,
  ScanSnapshot,
  SettingsPublic,
  SettingsUpdate,
  PresetBatchDeleteResult,
  PresetDeleteResult,
  PresetPromoteResult,
  DeferredDuplicateCleanupResult,
  UpdateCheckResult,
  TempCleanupResult,
  VaultItemRecord,
  WatcherHintRecord,
  WatcherHintRequest,
  WatcherStatus,
} from './types';

const JSON_HEADERS: HeadersInit = { 'Content-Type': 'application/json' };

const ERROR_CODE_MESSAGES: Record<number, string> = {
  400: '请求无效',
  401: '未授权',
  403: '无权访问',
  404: '资源不存在',
  409: '状态冲突',
  413: '文件过大',
  415: '不支持的文件类型',
  422: '参数校验失败',
  429: '请求过于频繁',
  500: '服务器内部错误',
  502: '上游服务错误',
  503: '服务暂不可用',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function asText(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

function formatLoc(loc: unknown): string {
  if (!Array.isArray(loc)) return '';
  return loc.filter((part) => typeof part === 'string').join(' › ');
}

function detailMessage(detail: unknown): string | null {
  if (typeof detail === 'string') return asText(detail);
  if (!Array.isArray(detail)) return null;
  const parts = detail
    .map((item) => {
      if (typeof item === 'string') return asText(item);
      if (!isRecord(item)) return null;
      const loc = formatLoc(item.loc);
      const msg = asText(item.msg);
      if (loc && msg) return `${loc}: ${msg}`;
      return msg ?? loc;
    })
    .filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join('；') : null;
}

function errorMessage(body: unknown): string | null {
  if (!isRecord(body)) return null;
  if (body.detail !== undefined) {
    const message = detailMessage(body.detail);
    if (message) return message;
  }
  if (body.error !== undefined) {
    const inner = isRecord(body.error) ? body.error.message : body.error;
    const message = asText(inner);
    if (message) return message;
  }
  return asText(body.message);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

async function failureMessage(res: Response): Promise<string> {
  const text = await res.text().catch(() => '');
  const fallback = ERROR_CODE_MESSAGES[res.status] ?? `${res.status} ${res.statusText}`.trim();
  const message = errorMessage(text ? parseJson(text) : null);
  return message ?? fallback;
}

export async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(await failureMessage(res));
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (text.length === 0) return undefined as T;
  const data = parseJson(text);
  if (!res.headers.get('content-type')?.includes('application/json') && typeof data === 'string') {
    throw new Error(`响应格式无效：${url}`);
  }
  return data as T;
}

function jsonBody(body: unknown): RequestInit {
  return { headers: JSON_HEADERS, body: JSON.stringify(body) };
}

export function getHealth(): Promise<HealthResponse> {
  return request<HealthResponse>('/api/health');
}

export function getScan(): Promise<ScanSnapshot> {
  return request<ScanSnapshot>('/api/scan');
}

export function refreshScan(): Promise<ScanSnapshot> {
  return request<ScanSnapshot>('/api/scan/refresh', { method: 'POST' });
}

export function getSettings(): Promise<SettingsPublic> {
  return request<SettingsPublic>('/api/settings');
}

export function updateSettings(patch: SettingsUpdate): Promise<SettingsPublic> {
  return request<SettingsPublic>('/api/settings', { method: 'PUT', ...jsonBody(patch) });
}

export function checkCanvasDependencies(
  state: CanvasSniffedState,
  signal?: AbortSignal,
): Promise<CanvasDependencyCheckResponse> {
  return request<CanvasDependencyCheckResponse>('/api/canvas/check-dependencies', {
    method: 'POST',
    signal,
    ...jsonBody({
      canvas_id: state.canvasId,
      canvas_url: state.canvasUrl,
      title: state.title,
      hints: state.dependencies.map(({ ugcId, slug, name, url }) => ({ ugc_id: ugcId, slug, name, url })),
    }),
  });
}

export function syncCurseForge(
  modIds?: number[],
  forceRefresh?: boolean,
): Promise<CurseForgeSyncResult> {
  return request<CurseForgeSyncResult>('/api/curseforge/sync', {
    method: 'POST',
    ...jsonBody({ mod_ids: modIds ?? null, force_refresh: forceRefresh ?? false }),
  });
}

export function getCurseForgeCategories(forceRefresh?: boolean): Promise<CurseForgeCategoriesResponse> {
  const qs = forceRefresh ? '?force_refresh=true' : '';
  return request<CurseForgeCategoriesResponse>(`/api/curseforge/categories${qs}`);
}

export interface CurseForgeSearchParams {
  search_filter?: string;
  category_id?: number | null;
  class_id?: number | null;
  sort_field?: number;
  sort_order?: 'asc' | 'desc';
  index?: number;
  page_size?: number;
  force_refresh?: boolean;
}

export function searchCurseForgeMods(
  params: CurseForgeSearchParams = {},
): Promise<CurseForgeSearchResponse> {
  const sp = new URLSearchParams();
  if (params.search_filter?.trim()) sp.set('search_filter', params.search_filter.trim());
  if (params.category_id !== undefined && params.category_id !== null) {
    sp.set('category_id', String(params.category_id));
  }
  if (params.class_id !== undefined && params.class_id !== null) {
    sp.set('class_id', String(params.class_id));
  }
  if (params.sort_field !== undefined) sp.set('sort_field', String(params.sort_field));
  if (params.sort_order) sp.set('sort_order', params.sort_order);
  if (params.index !== undefined) sp.set('index', String(params.index));
  if (params.page_size !== undefined) sp.set('page_size', String(params.page_size));
  if (params.force_refresh) sp.set('force_refresh', 'true');
  const query = sp.toString();
  return request<CurseForgeSearchResponse>(`/api/curseforge/search${query ? `?${query}` : ''}`);
}

export function getCurseForgeModDetail(
  modId: number,
  forceRefresh?: boolean,
): Promise<CurseForgeModDetail> {
  const qs = forceRefresh ? '?force_refresh=true' : '';
  return request<CurseForgeModDetail>(`/api/curseforge/mods/${modId}${qs}`);
}

export function installCurseForgeMod(
  modId: number,
  fileId?: number | null,
): Promise<DownloadBatchStatus> {
  return request<DownloadBatchStatus>(`/api/curseforge/mods/${modId}/install`, {
    method: 'POST',
    ...jsonBody({ file_id: fileId ?? null }),
  });
}

export function testCurseForgeConnection(): Promise<CurseForgeTestResult> {
  return request<CurseForgeTestResult>('/api/curseforge/test-connection', { method: 'POST' });
}

export function uploadVaultFile(
  file: File,
  ugcId?: number | null,
  displayName?: string,
): Promise<VaultItemRecord> {
  const form = new FormData();
  form.append('file', file);
  if (ugcId !== undefined && ugcId !== null) form.append('ugc_id', String(ugcId));
  if (displayName !== undefined && displayName.trim().length > 0) {
    form.append('display_name', displayName);
  }
  return request<VaultItemRecord>('/api/vault/ingest-upload', { method: 'POST', body: form });
}

export function ingestLocalMods(projectNames: string[]): Promise<IngestLocalResult> {
  return request<IngestLocalResult>('/api/vault/ingest-local', {
    method: 'POST',
    ...jsonBody({ project_names: projectNames }),
  });
}

export function rescueManagedMods(): Promise<RescueResult> {
  return request<RescueResult>('/api/vault/rescue-managed', { method: 'POST' });
}

export function deployVaultItem(itemId: string): Promise<VaultItemRecord> {
  return request<VaultItemRecord>(`/api/vault/${encodeURIComponent(itemId)}/deploy`, {
    method: 'POST',
  });
}

export function restoreVault(): Promise<RestoreResult> {
  return request<RestoreResult>('/api/vault/restore', { method: 'POST' });
}

export function deleteVaultItem(
  itemId: string,
  undeploy?: boolean,
): Promise<{ deleted: boolean }> {
  return request<{ deleted: boolean }>(
    `/api/vault/${encodeURIComponent(itemId)}?undeploy=${undeploy ? 'true' : 'false'}`,
    { method: 'DELETE' },
  );
}

export function patchModState(
  projectName: string,
  body: { enabled?: boolean; load_order?: number; enable_on_lobby?: boolean },
): Promise<{ project_name: string; enabled: boolean; load_order: number }> {
  return request<{ project_name: string; enabled: boolean; load_order: number }>(
    `/api/mods/${encodeURIComponent(projectName)}/state`,
    { method: 'PATCH', ...jsonBody(body) },
  );
}

export function updateModStatesBatch(items: ModStateBatchItem[]): Promise<ModStateBatchResult> {
  return request<ModStateBatchResult>('/api/mods/state/batch', {
    method: 'PUT',
    ...jsonBody({ items }),
  });
}

export function listBackups(): Promise<BackupRecord[]> {
  return request<BackupRecord[]>('/api/backups');
}

export function createModstateBackup(): Promise<BackupRecord> {
  return request<BackupRecord>('/api/backups/modstate', { method: 'POST' });
}

export function restoreModstateBackup(filename: string): Promise<BackupRestoreResult> {
  return request<BackupRestoreResult>('/api/backups/modstate/restore', {
    method: 'POST',
    ...jsonBody({ filename }),
  });
}

export function cleanupTempRemnants(): Promise<TempCleanupResult> {
  return request<TempCleanupResult>('/api/maintenance/cleanup-temp', { method: 'POST' });
}

export const GITHUB_RELEASES_PAGE = 'https://github.com/mason11112222/ZOIKit/releases';

export function checkAppUpdate(force = false): Promise<UpdateCheckResult> {
  return request<UpdateCheckResult>(`/api/app/update-check?force=${force}`);
}

export function promotePresets(presetKeys: string[]): Promise<PresetPromoteResult> {
  return request<PresetPromoteResult>('/api/presets/promote', {
    method: 'POST',
    body: JSON.stringify({ preset_keys: presetKeys }),
  });
}

export function cleanupDeferredDuplicates(presetKey?: string): Promise<DeferredDuplicateCleanupResult> {
  const query = presetKey ? `?preset_key=${encodeURIComponent(presetKey)}` : '';
  return request<DeferredDuplicateCleanupResult>(`/api/presets/cleanup-deferred-duplicates${query}`, { method: 'POST' });
}

export function deleteLocalPreset(presetKey: string): Promise<PresetDeleteResult> {
  return request<PresetDeleteResult>('/api/presets/delete', {
    method: 'POST',
    ...jsonBody({ preset_key: presetKey }),
  });
}

export function deleteLocalPresetsBatch(presetKeys: string[]): Promise<PresetBatchDeleteResult> {
  return request<PresetBatchDeleteResult>('/api/presets/delete-batch', {
    method: 'POST',
    ...jsonBody({ preset_keys: presetKeys }),
  });
}

export function upsertCanvasPresetMeta(meta: CanvasPresetMetaRequest): Promise<CanvasPresetMetaRecord> {
  return request<CanvasPresetMetaRecord>('/api/canvas/preset-meta', {
    method: 'POST',
    ...jsonBody(meta),
  });
}

export function startDownloads(modIds?: number[], concurrency?: number): Promise<DownloadBatchStatus> {
  return request<DownloadBatchStatus>('/api/downloads/start', {
    method: 'POST',
    ...jsonBody({ mod_ids: modIds ?? null, concurrency: concurrency ?? 4 }),
  });
}

export function getDownloadStatus(): Promise<DownloadStatusResponse> {
  return request<DownloadStatusResponse>('/api/downloads/status');
}

export function getWatcherStatus(): Promise<WatcherStatus> {
  return request<WatcherStatus>('/api/watcher/status');
}

export function toggleWatcher(enabled: boolean): Promise<WatcherStatus> {
  return request<WatcherStatus>('/api/watcher/toggle', { method: 'POST', ...jsonBody({ enabled }) });
}

export function scanWatcherNow(): Promise<WatcherStatus> {
  return request<WatcherStatus>('/api/watcher/scan-now', { method: 'POST' });
}

export function addWatcherHint(hint: WatcherHintRequest): Promise<WatcherHintRecord> {
  return request<WatcherHintRecord>('/api/watcher/hints', { method: 'POST', ...jsonBody(hint) });
}

export function deleteWatcherHint(hintId: string): Promise<{ deleted: boolean }> {
  return request<{ deleted: boolean }>(`/api/watcher/hints/${encodeURIComponent(hintId)}`, {
    method: 'DELETE',
  });
}

export function listProfiles(): Promise<ModProfileRecord[]> {
  return request<ModProfileRecord[]>('/api/profiles');
}

export function createProfile(req: ProfileCreateRequest): Promise<ModProfileRecord> {
  return request<ModProfileRecord>('/api/profiles', { method: 'POST', ...jsonBody(req) });
}

export function captureProfile(profileId: string): Promise<ModProfileRecord> {
  return request<ModProfileRecord>(`/api/profiles/${encodeURIComponent(profileId)}/capture`, {
    method: 'PUT',
  });
}

export function applyProfile(profileId: string): Promise<ProfileApplyResult> {
  return request<ProfileApplyResult>(`/api/profiles/${encodeURIComponent(profileId)}/apply`, {
    method: 'POST',
  });
}

export function getProfileDiff(profileId: string): Promise<ProfileDiffResult> {
  return request<ProfileDiffResult>(`/api/profiles/${encodeURIComponent(profileId)}/diff`);
}

export function deleteProfile(profileId: string): Promise<{ deleted: boolean }> {
  return request<{ deleted: boolean }>(`/api/profiles/${encodeURIComponent(profileId)}`, {
    method: 'DELETE',
  });
}

export function cleanupOrphans(req?: OrphanCleanupRequest): Promise<OrphanCleanupResult> {
  return request<OrphanCleanupResult>('/api/vault/cleanup-orphans', {
    method: 'POST',
    ...jsonBody(req ?? {}),
  });
}

export function launchGame(autoRestore?: boolean): Promise<LaunchGameResult> {
  return request<LaunchGameResult>('/api/game/launch', {
    method: 'POST',
    ...jsonBody({ auto_restore: autoRestore ?? false }),
  });
}

export function openLocalPath(path: string): Promise<{ opened: string }> {
  return request<{ opened: string }>('/api/system/open-path', {
    method: 'POST',
    ...jsonBody({ path }),
  });
}
