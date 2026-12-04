import type {
  BackupRecord,
  CurseForgeSyncResult,
  RescueResult,
  RestoreResult,
  ScanSnapshot,
  SettingsPublic,
  SettingsUpdate,
  VaultItemRecord,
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

export function syncCurseForge(
  modIds?: number[],
  forceRefresh?: boolean,
): Promise<CurseForgeSyncResult> {
  return request<CurseForgeSyncResult>('/api/curseforge/sync', {
    method: 'POST',
    ...jsonBody({ mod_ids: modIds ?? null, force_refresh: forceRefresh ?? false }),
  });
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
  body: { enabled?: boolean; load_order?: number },
): Promise<{ project_name: string; enabled: boolean; load_order: number }> {
  return request<{ project_name: string; enabled: boolean; load_order: number }>(
    `/api/mods/${encodeURIComponent(projectName)}/state`,
    { method: 'PATCH', ...jsonBody(body) },
  );
}

export function listBackups(): Promise<BackupRecord[]> {
  return request<BackupRecord[]>('/api/backups');
}

export function createModstateBackup(): Promise<BackupRecord> {
  return request<BackupRecord>('/api/backups/modstate', { method: 'POST' });
}
