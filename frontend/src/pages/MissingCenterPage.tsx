import { useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent as ReactDragEvent } from 'react';
import {
  AlertCircle,
  ArchiveRestore,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  ClipboardCopy,
  Download,
  ExternalLink,
  FileUp,
  KeyRound,
  Loader2,
  RefreshCw,
  ScanLine,
  Search,
  ShieldCheck,
  Upload,
  User,
  X,
} from 'lucide-react';
import { ModPresenceBadge } from '../components/StatusBadge';
import type {
  DownloadBatchStatus,
  DownloadItemStatus,
  DownloadStatusResponse,
  DownloadTaskState,
  ModRecord,
  ScanSnapshot,
  WatcherEvent,
  WatcherStatus,
} from '../types';

type MissingFilter = 'all' | 'main' | 'presets';

interface MissingCenterPageProps {
  snapshot: ScanSnapshot;
  busyAction: string | null;
  watcherStatus: WatcherStatus | null;
  downloadStatus: DownloadStatusResponse | null;
  onSyncCurseForge: (forceRefresh?: boolean) => Promise<void>;
  onUploadForMod: (file: File, ugcId: number | null, displayName: string) => Promise<void>;
  onStartDownloads: (modIds?: number[]) => Promise<void>;
  onToggleWatcher: (enabled: boolean) => Promise<void>;
  onScanWatcherNow: () => Promise<void>;
  onRegisterWatcherHint: (mod: ModRecord) => void;
}

const CARD = 'rounded-xl border border-white/10 bg-[#181A1F]';
const INPUT_CLASS =
  'h-9 w-full rounded-lg border border-white/10 bg-[#20232A] pl-9 pr-9 text-sm text-[#ECEEF2] outline-none transition placeholder:text-[#949BA8]/70 focus:border-[#E86F51]/60 focus:ring-2 focus:ring-[#E86F51]/20';
const PILL_BASE =
  'inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition';
const PILL_ACTIVE = 'border-[#E86F51]/60 bg-[#E86F51]/10 text-[#E86F51]';
const PILL_IDLE =
  'border-white/10 bg-[#20232A] text-[#949BA8] hover:border-white/20 hover:text-[#ECEEF2]';
const PRIMARY_BTN =
  'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[#E86F51] px-3 text-xs font-medium text-white transition hover:bg-[#D85E40] disabled:cursor-not-allowed disabled:opacity-50';
const SECONDARY_BTN =
  'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-white/10 bg-[#20232A] px-3 text-xs font-medium text-[#ECEEF2] transition hover:border-white/20 hover:bg-[#262A32] disabled:cursor-not-allowed disabled:opacity-50';
const ICON_BTN =
  'inline-flex h-7 items-center justify-center gap-1 rounded-md border border-white/10 bg-[#20232A] px-2 text-[11px] font-medium text-[#949BA8] transition hover:border-white/20 hover:text-[#ECEEF2] disabled:cursor-not-allowed disabled:opacity-40';
const PROGRESS_TRACK = 'h-1.5 w-full overflow-hidden rounded-full bg-white/10';
const STATUS_PILL_BASE =
  'inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10px] font-medium leading-4';

const FILTERS: { value: MissingFilter; label: string }[] = [
  { value: 'all', label: '全部缺失' },
  { value: 'main', label: '仅主存档依赖' },
  { value: 'presets', label: '多预设高频引用' },
];

const ACCEPTED_EXTENSIONS = ['.zip', '.pak'];

const DOWNLOAD_ITEM_LABELS: Record<DownloadTaskState, string> = {
  queued: '排队中',
  downloading: '下载中',
  ingesting: '入库中',
  completed: '已完成',
  failed: '失败',
  skipped: '已跳过',
};

const DOWNLOAD_ITEM_PILLS: Record<DownloadTaskState, string> = {
  queued: 'border-white/10 bg-white/5 text-[#949BA8]',
  downloading: 'border-[#E86F51]/40 bg-[#E86F51]/10 text-[#E86F51]',
  ingesting: 'border-[#8B7BF0]/40 bg-[#8B7BF0]/10 text-[#B4A9FF]',
  completed: 'border-[#3FB984]/40 bg-[#3FB984]/10 text-[#3FB984]',
  failed: 'border-[#E05A5A]/40 bg-[#E05A5A]/10 text-[#E05A5A]',
  skipped: 'border-[#E5A93B]/40 bg-[#E5A93B]/10 text-[#E5A93B]',
};

function isMissing(mod: ModRecord): boolean {
  return mod.presence === 'missing' || mod.presence === 'vault_only';
}

function isPresetHotspot(mod: ModRecord): boolean {
  return mod.preset_ref_count > 1;
}

function isDirectDownloadable(mod: ModRecord): boolean {
  return mod.ugc_id !== null && mod.allow_mod_distribution === true && Boolean(mod.download_url);
}

function compareMissing(a: ModRecord, b: ModRecord): number {
  if (a.in_main_save !== b.in_main_save) return a.in_main_save ? -1 : 1;
  if (a.preset_ref_count !== b.preset_ref_count) return b.preset_ref_count - a.preset_ref_count;
  return a.name.localeCompare(b.name, 'zh-CN');
}

function matchesFilter(mod: ModRecord, filter: MissingFilter): boolean {
  switch (filter) {
    case 'main':
      return mod.in_main_save;
    case 'presets':
      return isPresetHotspot(mod);
    case 'all':
      return true;
  }
}

function matchesQuery(mod: ModRecord, query: string): boolean {
  if (query.length === 0) return true;
  const needle = query.toLowerCase();
  return (
    mod.name.toLowerCase().includes(needle) ||
    mod.author.toLowerCase().includes(needle) ||
    (mod.project_name ?? '').toLowerCase().includes(needle) ||
    (mod.ugc_id !== null && String(mod.ugc_id).includes(needle))
  );
}

function hasAcceptedExtension(file: File): boolean {
  const name = file.name.toLowerCase();
  return ACCEPTED_EXTENSIONS.some((ext) => name.endsWith(ext));
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : '操作失败，请重试';
}

function eventStatusInfo(status: string): { label: string; pill: string } {
  if (status === 'ingested') {
    return { label: '已入库', pill: 'border-[#3FB984]/40 bg-[#3FB984]/10 text-[#3FB984]' };
  }
  if (status === 'ignored') {
    return { label: '已跳过', pill: 'border-white/10 bg-white/5 text-[#949BA8]' };
  }
  if (status === 'error') {
    return { label: '失败', pill: 'border-[#E05A5A]/40 bg-[#E05A5A]/10 text-[#E05A5A]' };
  }
  return { label: status, pill: 'border-white/10 bg-white/5 text-[#949BA8]' };
}

function eventNote(event: WatcherEvent): string {
  if (event.message) return event.message;
  return event.match_reason;
}

function formatTimestamp(value: string): string {
  if (value.length === 0) return '';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString('zh-CN', { hour12: false });
}

function itemErrorText(status: DownloadTaskState, error: string | null): string {
  if (error) return error;
  if (status === 'failed') return '下载失败';
  if (status === 'skipped') return '已跳过';
  return '';
}

function progressPercent(batch: DownloadBatchStatus): number {
  const settled = batch.completed + batch.failed + batch.skipped;
  return (settled / Math.max(1, batch.total)) * 100;
}

function legacyCopy(text: string): boolean {
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

async function copyText(text: string): Promise<boolean> {
  if (!navigator.clipboard || !window.isSecureContext) return legacyCopy(text);
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return legacyCopy(text);
  }
}

function ModThumb({ mod }: { mod: ModRecord }) {
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    setBroken(false);
  }, [mod.thumbnail_url]);

  const showImage = Boolean(mod.thumbnail_url) && !broken;
  return (
    <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-[#20232A]">
      {showImage && mod.thumbnail_url ? (
        <img
          src={mod.thumbnail_url}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setBroken(true)}
          className="size-full object-cover"
        />
      ) : (
        <span className="font-mono text-[10px] leading-none text-[#949BA8] tabular-nums">
          {mod.ugc_id !== null ? `#${mod.ugc_id}` : (mod.project_name ?? 'N/A').slice(0, 6)}
        </span>
      )}
    </span>
  );
}

function WatcherPanel({
  watcherStatus,
  busy,
  watcherBusy,
  onToggleWatcher,
  onScanWatcherNow,
}: {
  watcherStatus: WatcherStatus | null;
  busy: boolean;
  watcherBusy: boolean;
  onToggleWatcher: (enabled: boolean) => Promise<void>;
  onScanWatcherNow: () => Promise<void>;
}) {
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const running = watcherStatus?.running === true;
  const events = watcherStatus?.recent_events ?? [];
  const hints = watcherStatus?.active_hints ?? [];

  const runAction = async (action: () => Promise<void>) => {
    setError(null);
    try {
      await action();
    } catch (actionError) {
      setError(errorText(actionError));
    }
  };

  return (
    <section className="rounded-xl border border-white/10 bg-[#181A1F] px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span
          className={`inline-flex items-center gap-2 text-xs font-medium ${
            running ? 'text-[#3FB984]' : 'text-[#949BA8]'
          }`}
        >
          <span className="relative flex size-2 shrink-0">
            {running ? (
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-[#3FB984] opacity-75" />
            ) : null}
            <span
              className={`relative inline-flex size-2 rounded-full ${
                running ? 'bg-[#3FB984]' : 'bg-[#5A606C]'
              }`}
            />
          </span>
          {running ? '监听 Downloads 目录中' : '下载目录监听未开启'}
        </span>

        <span
          className="min-w-0 max-w-[18rem] truncate font-mono text-[11px] text-[#949BA8]"
          title={watcherStatus?.downloads_dir ?? ''}
        >
          {watcherStatus?.downloads_dir || '未配置下载目录'}
        </span>

        <span className="text-[11px] text-[#949BA8] tabular-nums">{hints.length} 个待匹配</span>
        <span className="text-[11px] text-[#3FB984] tabular-nums">
          已自动入库 {watcherStatus?.ingested_count ?? 0}
        </span>

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            role="switch"
            aria-checked={running}
            aria-label={running ? '关闭 Downloads 目录监听' : '开启 Downloads 目录监听'}
            disabled={busy || watcherStatus === null}
            onClick={() => void runAction(() => onToggleWatcher(!running))}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition disabled:cursor-not-allowed disabled:opacity-50 ${
              running ? 'border-[#3FB984]/60 bg-[#3FB984]/30' : 'border-white/10 bg-[#20232A]'
            }`}
          >
            <span
              className={`inline-block size-3.5 rounded-full transition ${
                running ? 'translate-x-[1.15rem] bg-[#3FB984]' : 'translate-x-0.5 bg-[#949BA8]'
              }`}
            />
          </button>
          <button
            type="button"
            onClick={() => void runAction(onScanWatcherNow)}
            disabled={busy || watcherStatus === null}
            className={`${ICON_BTN} h-7`}
          >
            {watcherBusy ? <Loader2 className="size-3 animate-spin" /> : <ScanLine className="size-3" />}
            立即扫描
          </button>
          {events.length > 0 ? (
            <button
              type="button"
              onClick={() => setExpanded((value) => !value)}
              aria-expanded={expanded}
              className={`${ICON_BTN} h-7`}
            >
              {expanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
              监听日志 <span className="tabular-nums opacity-70">{events.length}</span>
            </button>
          ) : null}
        </div>
      </div>

      {error ? (
        <p role="alert" className="mt-2 break-all text-[11px] text-[#E05A5A]">
          监听操作失败：{error}
        </p>
      ) : null}

      {expanded && events.length > 0 ? (
        <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto rounded-lg border border-white/10 bg-[#111215]/60 p-1.5">
          {events.map((event) => {
            const info = eventStatusInfo(event.status);
            const note = eventNote(event);
            return (
              <li key={event.event_id} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 py-0.5">
                <span className={`${STATUS_PILL_BASE} ${info.pill}`}>{info.label}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-[#ECEEF2]/85" title={event.filename}>
                  {event.filename || event.display_name || '未知文件'}
                </span>
                {note ? (
                  <span className="min-w-0 truncate text-[10px] text-[#949BA8]" title={note}>
                    {note}
                  </span>
                ) : null}
                <span className="shrink-0 font-mono text-[10px] text-[#949BA8]/70 tabular-nums">
                  {formatTimestamp(event.timestamp)}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}

function DownloadItemRow({ item }: { item: DownloadItemStatus }) {
  const label = DOWNLOAD_ITEM_LABELS[item.status] ?? item.status;
  const pill = DOWNLOAD_ITEM_PILLS[item.status] ?? 'border-white/10 bg-white/5 text-[#949BA8]';
  const problem = itemErrorText(item.status, item.error);
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 py-0.5">
      <span className={`${STATUS_PILL_BASE} ${pill}`}>
        {item.status === 'downloading' || item.status === 'ingesting' ? (
          <Loader2 className="mr-1 size-2.5 animate-spin" />
        ) : null}
        {label}
      </span>
      <span className="min-w-0 flex-1 truncate text-[11px] text-[#ECEEF2]/85" title={item.name}>
        {item.name || `UGC ${item.ugc_id}`}
      </span>
      {problem ? (
        <span
          className={`min-w-0 truncate text-[10px] ${
            item.status === 'failed' ? 'text-[#E05A5A]' : 'text-[#E5A93B]'
          }`}
          title={problem}
        >
          {problem}
        </span>
      ) : null}
    </li>
  );
}

function DownloadProgressCard({ batch }: { batch: DownloadBatchStatus }) {
  const [expanded, setExpanded] = useState(true);
  const percent = progressPercent(batch);
  const running = batch.running;

  return (
    <section className={`${CARD} space-y-2 px-4 py-3`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span
          className={`inline-flex items-center gap-1.5 text-xs font-medium ${
            running ? 'text-[#E86F51]' : 'text-[#3FB984]'
          }`}
        >
          {running ? <Loader2 className="size-3.5 animate-spin" /> : <CheckCircle2 className="size-3.5" />}
          {running ? '多线程下载中' : '下载批次已结束'}
        </span>
        <span className="text-[11px] text-[#ECEEF2] tabular-nums">
          已完成 {batch.completed} / {batch.total}
        </span>
        {batch.failed > 0 ? (
          <span className="text-[11px] text-[#E05A5A] tabular-nums">失败 {batch.failed}</span>
        ) : null}
        {batch.skipped > 0 ? (
          <span className="text-[11px] text-[#E5A93B] tabular-nums">跳过 {batch.skipped}</span>
        ) : null}
        <span className="ml-auto text-[10px] text-[#949BA8] tabular-nums">{Math.round(percent)}%</span>
        {batch.items.length > 0 ? (
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            aria-expanded={expanded}
            className={`${ICON_BTN} h-6`}
          >
            {expanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
            明细
          </button>
        ) : null}
      </div>

      <div
        className={PROGRESS_TRACK}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
      >
        <div
          className={`h-full rounded-full transition-all ${running ? 'bg-[#E86F51]' : 'bg-[#3FB984]'}`}
          style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
        />
      </div>

      {expanded && batch.items.length > 0 ? (
        <ul className="max-h-48 space-y-0.5 overflow-y-auto rounded-lg border border-white/10 bg-[#111215]/60 p-1.5">
          {batch.items.map((item) => (
            <DownloadItemRow key={`${batch.batch_id}-${item.ugc_id}`} item={item} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

interface MissingRowProps {
  mod: ModRecord;
  busy: boolean;
  syncing: boolean;
  downloading: boolean;
  onUpload: (file: File) => Promise<void>;
  onDirectDownload: () => Promise<void>;
  onRegisterWatcherHint: (mod: ModRecord) => void;
}

function MissingRow({
  mod,
  busy,
  syncing,
  downloading,
  onUpload,
  onDirectDownload,
  onRegisterWatcherHint,
}: MissingRowProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [startingDownload, setStartingDownload] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);
  const dragDepth = useRef(0);
  const disabled = busy || syncing || uploading;
  const directDownloadable = isDirectDownloadable(mod);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    if (!notice || notice.kind === 'error') return;
    const timer = window.setTimeout(() => setNotice(null), 2600);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const handleCopied = async () => {
    const ok = await copyText(mod.name);
    if (ok) {
      setCopied(true);
      setNotice(null);
    } else {
      setNotice({ kind: 'error', text: '复制失败，请手动选择名称' });
    }
  };

  const handleFiles = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    if (!hasAcceptedExtension(file)) {
      setNotice({ kind: 'error', text: '仅支持 .zip / .pak 文件' });
      return;
    }
    setNotice(null);
    setUploading(true);
    try {
      await onUpload(file);
    } catch (error) {
      setNotice({ kind: 'error', text: errorText(error) });
    } finally {
      setUploading(false);
    }
  };

  const handleDirectDownload = async () => {
    setNotice(null);
    setStartingDownload(true);
    try {
      await onDirectDownload();
    } catch (error) {
      setNotice({ kind: 'error', text: errorText(error) });
    } finally {
      setStartingDownload(false);
    }
  };

  const handleDragEnter = (event: ReactDragEvent<HTMLLIElement>) => {
    event.preventDefault();
    if (disabled) return;
    dragDepth.current += 1;
    setDragging(true);
  };

  const handleDragOver = (event: ReactDragEvent<HTMLLIElement>) => {
    event.preventDefault();
  };

  const handleDragLeave = (event: ReactDragEvent<HTMLLIElement>) => {
    event.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };

  const handleDrop = (event: ReactDragEvent<HTMLLIElement>) => {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    if (disabled) return;
    const dropped = event.dataTransfer.files;
    if (dropped && dropped.length > 1) {
      setNotice({ kind: 'info', text: `本行仅处理 1 个文件，已选取 ${dropped[0].name}` });
    }
    void handleFiles(dropped);
  };

  return (
    <li
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`relative flex flex-col gap-3 px-4 py-3 transition sm:flex-row sm:items-center ${
        dragging ? 'bg-[#E86F51]/10 ring-1 ring-inset ring-[#E86F51]/50' : 'hover:bg-white/[0.02]'
      }`}
    >
      <input
        ref={inputRef}
        type="file"
        accept=".zip,.pak"
        tabIndex={-1}
        aria-hidden="true"
        className="hidden"
        onChange={(event) => {
          void handleFiles(event.target.files);
          event.target.value = '';
        }}
      />
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <ModThumb mod={mod} />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-sm font-medium text-[#ECEEF2]" title={mod.name}>
              {mod.name}
            </span>
            <ModPresenceBadge presence={mod.presence} />
            {mod.in_main_save ? (
              <span className="shrink-0 rounded-full border border-[#E86F51]/30 bg-[#E86F51]/10 px-2 py-0.5 text-[11px] font-medium leading-4 text-[#E86F51]">
                主存档必需
              </span>
            ) : null}
            {mod.preset_ref_count > 0 ? (
              <span className="shrink-0 rounded-full border border-[#E5A93B]/30 bg-[#E5A93B]/10 px-2 py-0.5 text-[11px] font-medium leading-4 text-[#E5A93B] tabular-nums">
                被 {mod.preset_ref_count} 个预设引用
              </span>
            ) : null}
            {mod.allow_mod_distribution === false ? (
              <span
                className="shrink-0 rounded-full border border-[#E5A93B]/20 bg-white/5 px-2 py-0.5 text-[11px] font-medium leading-4 text-[#949BA8]"
                title="作者未开放直链分发，需在 CurseForge 网页手动下载"
              >
                需网页下载
              </span>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#949BA8]">
            <span className="inline-flex min-w-0 items-center gap-1">
              <User className="size-3 shrink-0" />
              <span className="truncate">{mod.author || '未知作者'}</span>
            </span>
            <span className="inline-flex items-center gap-1 font-mono tabular-nums">
              UGC {mod.ugc_id ?? '—'}
            </span>
            {mod.project_name ? (
              <span className="truncate font-mono" title={mod.project_name}>
                {mod.project_name}
              </span>
            ) : null}
          </div>
          {notice ? (
            <p
              role={notice.kind === 'error' ? 'alert' : 'status'}
              className={`flex items-start gap-1 text-[11px] ${
                notice.kind === 'error' ? 'text-[#E05A5A]' : 'text-[#E5A93B]'
              }`}
            >
              <span className="break-all">{notice.text}</span>
            </p>
          ) : null}
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        {mod.cf_url ? (
          <a
            href={mod.cf_url}
            target="_blank"
            rel="noreferrer"
            onClick={() => onRegisterWatcherHint(mod)}
            className={`${SECONDARY_BTN} h-7 px-2 text-[11px] text-[#ECEEF2] no-underline`}
          >
            <ExternalLink className="size-3" />
            打开 CurseForge
          </a>
        ) : (
          <span
            className="inline-flex h-7 cursor-not-allowed items-center gap-1 rounded-lg border border-white/5 px-2 text-[11px] text-[#949BA8]/60"
            title="无 ugc_id，无法定位 CurseForge 页面"
          >
            <ExternalLink className="size-3" />
            打开 CurseForge
          </span>
        )}
        {directDownloadable ? (
          <button
            type="button"
            onClick={() => void handleDirectDownload()}
            disabled={disabled || downloading || startingDownload}
            title={downloading ? '下载批次进行中，请稍候' : '通过 CurseForge 直链下载并自动入库'}
            className={`${SECONDARY_BTN} h-7 px-2 text-[11px]`}
          >
            {startingDownload ? <Loader2 className="size-3 animate-spin" /> : <Download className="size-3" />}
            直链下载
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => void handleCopied()}
          className={`${ICON_BTN} ${copied ? 'border-[#3FB984]/40 text-[#3FB984]' : ''}`}
          aria-label={`复制名称 ${mod.name}`}
        >
          {copied ? <ClipboardCheck className="size-3" /> : <ClipboardCopy className="size-3" />}
          {copied ? '已复制' : '复制名称'}
        </button>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={disabled}
          className={`${PRIMARY_BTN} h-7 px-2 text-[11px]`}
        >
          {uploading ? <Loader2 className="size-3 animate-spin" /> : <FileUp className="size-3" />}
          {uploading ? '入库中' : '导入 .zip/.pak 入库'}
        </button>
      </div>

      {dragging ? (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-lg bg-[#111215]/80">
          <span className="inline-flex items-center gap-2 rounded-lg border border-dashed border-[#E86F51]/60 bg-[#181A1F] px-3 py-1.5 text-xs font-medium text-[#E86F51]">
            <ArchiveRestore className="size-3.5" />
            松开绑定到 UGC {mod.ugc_id ?? '—'}
          </span>
        </div>
      ) : null}
    </li>
  );
}

export default function MissingCenterPage({
  snapshot,
  busyAction,
  watcherStatus,
  downloadStatus,
  onSyncCurseForge,
  onUploadForMod,
  onStartDownloads,
  onToggleWatcher,
  onScanWatcherNow,
  onRegisterWatcherHint,
}: MissingCenterPageProps) {
  const [filter, setFilter] = useState<MissingFilter>('all');
  const [query, setQuery] = useState('');
  const [syncError, setSyncError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const syncing = busyAction === 'sync-curseforge';
  const watcherBusy = busyAction === 'scan-watcher' || busyAction === 'toggle-watcher';
  const busy = busyAction !== null;

  const missingMods = useMemo(
    () => snapshot.mods.filter(isMissing).sort(compareMissing),
    [snapshot.mods],
  );

  const downloadableMissing = useMemo(
    () => missingMods.filter(isDirectDownloadable),
    [missingMods],
  );

  const counts = useMemo(
    () => ({
      all: missingMods.length,
      main: missingMods.filter((mod) => mod.in_main_save).length,
      presets: missingMods.filter(isPresetHotspot).length,
    }),
    [missingMods],
  );

  const filtered = useMemo(
    () =>
      missingMods.filter(
        (mod) => matchesFilter(mod, filter) && matchesQuery(mod, query.trim().toLowerCase()),
      ),
    [missingMods, filter, query],
  );

  const batchRunning = downloadStatus?.running === true || downloadStatus?.batch?.running === true;
  const downloadLocked = downloadableMissing.length === 0 || busy || batchRunning;

  const handleSync = async (forceRefresh: boolean) => {
    setSyncError(null);
    try {
      await onSyncCurseForge(forceRefresh);
    } catch (error) {
      setSyncError(errorText(error));
    }
  };

  const handleStartDownloads = async () => {
    setDownloadError(null);
    try {
      await onStartDownloads();
    } catch (error) {
      setDownloadError(errorText(error));
    }
  };

  const handleUpload = (mod: ModRecord) => async (file: File) => {
    await onUploadForMod(file, mod.ugc_id, mod.name);
  };

  const handleDirectDownload = (mod: ModRecord) => async () => {
    if (mod.ugc_id === null) return;
    await onStartDownloads([mod.ugc_id]);
  };

  return (
    <div className="space-y-4">
      <WatcherPanel
        watcherStatus={watcherStatus}
        busy={busy}
        watcherBusy={watcherBusy}
        onToggleWatcher={onToggleWatcher}
        onScanWatcherNow={onScanWatcherNow}
      />

      <section className={`${CARD} flex flex-col gap-3 px-4 py-3 lg:flex-row lg:items-center lg:justify-between`}>
        <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-semibold leading-8 text-[#ECEEF2] tabular-nums">
              {counts.all}
            </span>
            <span className="text-xs text-[#949BA8]">个缺失 Mod</span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-[11px] text-[#949BA8]">主存档缺失</span>
            <span
              className={`text-sm font-semibold tabular-nums ${
                counts.main > 0 ? 'text-[#E05A5A]' : 'text-[#3FB984]'
              }`}
            >
              {counts.main}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleStartDownloads()}
            disabled={downloadLocked}
            title={
              batchRunning
                ? '已有下载批次进行中'
                : downloadableMissing.length === 0
                  ? '当前没有可直链下载的缺失 Mod'
                  : '并发下载所有支持直链分发的缺失 Mod'
            }
            className={PRIMARY_BTN}
          >
            {batchRunning ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Download className="size-3.5" />
            )}
            一键多线程下载 ({downloadableMissing.length})
          </button>
          <button
            type="button"
            onClick={() => void handleSync(false)}
            disabled={busy}
            className={SECONDARY_BTN}
          >
            {syncing ? <RefreshCw className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
            同步 CurseForge 元数据
          </button>
          <button
            type="button"
            onClick={() => void handleSync(true)}
            disabled={busy}
            className={SECONDARY_BTN}
          >
            <RefreshCw className="size-3.5" />
            强制刷新缓存
          </button>
        </div>
      </section>

      {downloadStatus?.batch ? <DownloadProgressCard batch={downloadStatus.batch} /> : null}

      {downloadError ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-[#E05A5A]/30 bg-[#E05A5A]/10 px-4 py-2.5 text-xs text-[#E05A5A]"
        >
          <AlertCircle className="mt-px size-3.5 shrink-0" />
          <span className="break-all">下载启动失败：{downloadError}</span>
        </div>
      ) : null}

      {syncError ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-[#E05A5A]/30 bg-[#E05A5A]/10 px-4 py-2.5 text-xs text-[#E05A5A]"
        >
          <span className="break-all">同步失败：{syncError}</span>
        </div>
      ) : null}

      {!snapshot.health.cf_api_key_configured ? (
        <div className="flex items-start gap-2.5 rounded-xl border border-[#E5A93B]/30 bg-[#E5A93B]/10 px-4 py-3">
          <KeyRound className="mt-0.5 size-4 shrink-0 text-[#E5A93B]" />
          <div className="min-w-0 space-y-0.5">
            <p className="text-sm font-semibold text-[#E5A93B]">未配置 CurseForge API Key，当前为降级模式</p>
            <p className="text-xs leading-5 text-[#ECEEF2]/70">
              缺失清单使用本地 <span className="font-mono">ModInfo.json</span> /{' '}
              <span className="font-mono">library.json</span> 的名称，并提供直接 CurseForge 链接；
              在设置中填入免费 API Key 后可获取封面、作者等完整元数据。
            </p>
          </div>
        </div>
      ) : null}

      <section className={`${CARD} flex flex-col gap-3 p-3 lg:flex-row lg:items-center lg:justify-between`}>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="缺失筛选">
          {FILTERS.map((item) => {
            const active = filter === item.value;
            return (
              <button
                key={item.value}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(item.value)}
                className={`${PILL_BASE} ${active ? PILL_ACTIVE : PILL_IDLE}`}
              >
                {item.label}
                <span className="tabular-nums opacity-70">{counts[item.value]}</span>
              </button>
            );
          })}
        </div>
        <div className="relative w-full lg:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#949BA8]" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索名称 / 作者 / UGC ID"
            aria-label="搜索缺失 Mod"
            className={INPUT_CLASS}
          />
          {query.length > 0 ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="清空搜索"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-[#949BA8] transition hover:text-[#ECEEF2]"
            >
              <X className="size-3.5" />
            </button>
          ) : null}
        </div>
      </section>

      {missingMods.length === 0 ? (
        <div className={`${CARD} flex flex-col items-center gap-3 px-6 py-14 text-center`}>
          <span className="flex size-12 items-center justify-center rounded-full border border-[#3FB984]/30 bg-[#3FB984]/10 text-[#3FB984]">
            <ShieldCheck className="size-6" />
          </span>
          <div className="space-y-1">
            <p className="text-sm font-semibold text-[#ECEEF2]">没有缺失的 Mod</p>
            <p className="text-xs text-[#949BA8]">主存档与 Canvas 预设引用的 CurseForge Mod 均已就绪</p>
          </div>
        </div>
      ) : filtered.length === 0 ? (
        <div className={`${CARD} flex flex-col items-center gap-3 px-6 py-12 text-center`}>
          <Search className="size-6 text-[#949BA8]" />
          <p className="text-sm text-[#ECEEF2]">没有匹配的缺失 Mod</p>
          <button
            type="button"
            onClick={() => {
              setFilter('all');
              setQuery('');
            }}
            className={SECONDARY_BTN}
          >
            <X className="size-3.5" />
            清除筛选
          </button>
        </div>
      ) : (
        <section className={`${CARD} overflow-hidden`}>
          <ul className="divide-y divide-white/5">
            {filtered.map((mod) => (
              <MissingRow
                key={mod.key}
                mod={mod}
                busy={busy}
                syncing={syncing}
                downloading={batchRunning}
                onUpload={handleUpload(mod)}
                onDirectDownload={handleDirectDownload(mod)}
                onRegisterWatcherHint={onRegisterWatcherHint}
              />
            ))}
          </ul>
          <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 px-4 py-2.5 text-[11px] text-[#949BA8]">
            <span className="tabular-nums">
              显示 {filtered.length} / {missingMods.length} 个（主存档优先）
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Upload className="size-3.5" />
              可拖拽 .zip / .pak 到对应行，自动绑定 UGC ID
            </span>
          </footer>
        </section>
      )}
    </div>
  );
}
