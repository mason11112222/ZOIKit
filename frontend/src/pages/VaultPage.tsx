import { useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent as ReactDragEvent } from 'react';
import {
  ArchiveRestore,
  ChevronDown,
  ChevronRight,
  CloudUpload,
  Eraser,
  FileArchive,
  FolderArchive,
  FolderOpen,
  Hash,
  LifeBuoy,
  Loader2,
  PackageOpen,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { CompatStatusBadge } from '../components/StatusBadge';
import type { OrphanCleanupResult, ScanSnapshot, VaultItemRecord } from '../types';

type VaultFilter = 'all' | 'ingested' | 'orphan' | 'pending';

interface VaultPageProps {
  snapshot: ScanSnapshot;
  busyAction: string | null;
  onUploadFile: (file: File, ugcId?: number | null) => Promise<void>;
  onRestoreVault: () => Promise<void>;
  onRescueManaged: () => Promise<void>;
  onDeployItem: (itemId: string) => Promise<void>;
  onDeleteItem: (itemId: string, undeploy: boolean) => Promise<void>;
  onUpdateModState: (
    projectName: string,
    patch: { enabled?: boolean; load_order?: number },
  ) => Promise<void>;
  onCleanupOrphans: () => Promise<OrphanCleanupResult>;
}

const CLEANUP_ACTION = 'cleanup-orphans';

const CARD = 'rounded-xl border border-white/10 bg-[#181A1F]';
const INPUT_CLASS =
  'h-8 rounded-lg border border-white/10 bg-[#20232A] px-2 text-sm text-[#ECEEF2] outline-none transition placeholder:text-[#949BA8]/70 focus:border-[#E86F51]/60 focus:ring-2 focus:ring-[#E86F51]/20';
const PILL_BASE =
  'inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition';
const PILL_ACTIVE = 'border-[#E86F51]/60 bg-[#E86F51]/10 text-[#E86F51]';
const PILL_IDLE =
  'border-white/10 bg-[#20232A] text-[#949BA8] hover:border-white/20 hover:text-[#ECEEF2]';
const ACTION_BTN =
  'inline-flex h-7 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-md border border-white/10 bg-[#20232A] px-2 text-[11px] font-medium text-[#ECEEF2] transition hover:border-white/20 hover:bg-[#262A32] disabled:cursor-not-allowed disabled:opacity-40';

const ACCEPTED_EXTENSIONS = ['.zip', '.pak'];

const FILTERS: { value: VaultFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'ingested', label: '已入库 Vault' },
  { value: 'orphan', label: '仅零引用孤儿' },
  { value: 'pending', label: '待恢复' },
];

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : '操作失败，请重试';
}

function hasAcceptedExtension(name: string): boolean {
  const lower = name.toLowerCase();
  return ACCEPTED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

function isOrphan(item: VaultItemRecord): boolean {
  return item.save_refs.length === 0 && item.preset_refs.length === 0;
}

function totalRefs(item: VaultItemRecord): number {
  return item.save_refs.length + item.preset_refs.length;
}

function matchesFilter(item: VaultItemRecord, filter: VaultFilter): boolean {
  switch (filter) {
    case 'ingested':
      return item.deployed;
    case 'orphan':
      return isOrphan(item);
    case 'pending':
      return !item.deployed;
    case 'all':
      return true;
  }
}

function matchesQuery(item: VaultItemRecord, query: string): boolean {
  if (query.length === 0) return true;
  const needle = query.toLowerCase();
  return (
    item.display_name.toLowerCase().includes(needle) ||
    item.project_name.toLowerCase().includes(needle) ||
    item.source_filename.toLowerCase().includes(needle) ||
    item.item_id.toLowerCase().includes(needle) ||
    (item.ugc_id !== null && String(item.ugc_id).includes(needle))
  );
}

function compareItems(a: VaultItemRecord, b: VaultItemRecord): number {
  if (a.deployed !== b.deployed) return a.deployed ? 1 : -1;
  const refs = totalRefs(b) - totalRefs(a);
  if (refs !== 0) return refs;
  return a.display_name.localeCompare(b.display_name, 'zh-CN');
}

function collectDroppedFiles(dataTransfer: DataTransfer): Promise<File[]> {
  const items = Array.from(dataTransfer.items ?? []);
  const entries = items
    .map((item) => (item.kind === 'file' ? item.webkitGetAsEntry() : null))
    .filter((entry): entry is FileSystemEntry => entry !== null);
  const directories = entries.filter((entry) => entry.isDirectory);
  if (directories.length === 0) return Promise.resolve(Array.from(dataTransfer.files));

  const readFileEntry = (entry: FileSystemFileEntry): Promise<File> =>
    new Promise((resolve, reject) => {
      entry.file(resolve, reject);
    });

  const readAll = (directory: FileSystemDirectoryEntry): Promise<File[]> =>
    new Promise((resolve) => {
      const reader = directory.createReader();
      const collected: File[] = [];
      const readBatch = () => {
        reader.readEntries(
          (batch) => {
            if (batch.length === 0) {
              resolve(collected);
              return;
            }
            void Promise.all(
              batch.map((child) =>
                child.isDirectory
                  ? readAll(child as FileSystemDirectoryEntry)
                  : child.isFile
                    ? readFileEntry(child as FileSystemFileEntry).catch(() => null)
                    : Promise.resolve(null),
              ),
            ).then((nested) => {
              for (const group of nested) {
                if (group === null) continue;
                if (Array.isArray(group)) collected.push(...group);
                else collected.push(group);
              }
              readBatch();
            });
          },
          () => resolve(collected),
        );
      };
      readBatch();
    });

  return Promise.all(
    entries.map((entry) =>
      entry.isDirectory
        ? readAll(entry as FileSystemDirectoryEntry)
        : readFileEntry(entry as FileSystemFileEntry)
            .then((file) => [file])
            .catch(() => []),
    ),
  ).then((groups) => groups.flat());
}

function ToggleSwitch({
  checked,
  disabled,
  label,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition disabled:cursor-not-allowed disabled:opacity-40 ${
        checked ? 'border-[#E86F51] bg-[#E86F51]' : 'border-white/15 bg-[#20232A]'
      }`}
    >
      <span
        className={`size-3.5 rounded-full bg-white shadow-sm transition-transform ${
          checked ? 'translate-x-[18px]' : 'translate-x-[3px]'
        }`}
      />
    </button>
  );
}

type BannerTone = 'emerald' | 'rose' | 'review';

function ReviewBanner({
  tone,
  text,
  action,
}: {
  tone: BannerTone;
  text: string;
  action?: { label: string; onClick: () => void };
}) {
  const palette = {
    emerald: 'border-[#3FB984]/30 bg-[#3FB984]/10 text-[#3FB984]',
    rose: 'border-[#E05A5A]/30 bg-[#E05A5A]/10 text-[#E05A5A]',
    review: 'border-[#5AB0E0]/30 bg-[#5AB0E0]/10 text-[#5AB0E0]',
  }[tone];
  return (
    <div
      role={tone === 'rose' ? 'alert' : 'status'}
      className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs ${palette}`}
    >
      <span className="break-all">{text}</span>
      {action ? (
        <button
          type="button"
          onClick={action.onClick}
          className="shrink-0 font-medium underline underline-offset-2 transition hover:opacity-80"
        >
          {action.label}
        </button>
      ) : null}
    </div>
  );
}

interface VaultRowProps {
  item: VaultItemRecord;
  busyAction: string | null;
  onDeploy: (itemId: string) => Promise<void>;
  onDelete: (itemId: string, undeploy: boolean) => Promise<void>;
  onUpdateState: (
    projectName: string,
    patch: { enabled?: boolean; load_order?: number },
  ) => Promise<void>;
  onError: (message: string) => void;
  onReview: (tone: BannerTone, message: string) => void;
}

function VaultRow({
  item,
  busyAction,
  onDeploy,
  onDelete,
  onUpdateState,
  onError,
  onReview,
}: VaultRowProps) {
  const deployAction = `deploy:${item.item_id}`;
  const deleteAction = `delete:${item.item_id}`;
  const stateAction = `state:${item.project_name}`;
  const deploying = busyAction === deployAction;
  const deleting = busyAction === deleteAction;
  const savingState = busyAction === stateAction;
  const rowBusy =
    deploying ||
    deleting ||
    savingState ||
    busyAction === 'restore' ||
    busyAction === 'rescue' ||
    busyAction === CLEANUP_ACTION;

  const [expanded, setExpanded] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [orderDraft, setOrderDraft] = useState(String(item.load_order));

  useEffect(() => {
    setOrderDraft(String(item.load_order));
  }, [item.load_order]);

  useEffect(() => {
    if (!confirming) return;
    const timer = window.setTimeout(() => setConfirming(false), 5000);
    return () => window.clearTimeout(timer);
  }, [confirming]);

  const zeroRefs = isOrphan(item);
  const saveRefs = item.save_refs;
  const presetRefs = item.preset_refs;

  const commitOrder = () => {
    const trimmed = orderDraft.trim();
    if (trimmed.length === 0) {
      setOrderDraft(String(item.load_order));
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isInteger(parsed) || parsed < 0) {
      setOrderDraft(String(item.load_order));
      onError(`加载顺序必须为非负整数：${item.display_name}`);
      return;
    }
    if (parsed === item.load_order) {
      setOrderDraft(String(item.load_order));
      return;
    }
    if (rowBusy) {
      setOrderDraft(String(item.load_order));
      return;
    }
    setOrderDraft(String(parsed));
    void onUpdateState(item.project_name, { load_order: parsed }).catch(() => {
      setOrderDraft(String(item.load_order));
    });
  };

  const handleToggle = (next: boolean) => {
    if (rowBusy) return;
    void onUpdateState(item.project_name, { enabled: next }).catch(() => undefined);
  };

  const handleDeploy = () => {
    if (rowBusy) return;
    void onDeploy(item.item_id)
      .then(() => onReview('emerald', `${item.display_name} 已重新部署到游戏目录`))
      .catch((error: unknown) => onError(`部署 ${item.display_name} 失败：${errorText(error)}`));
  };

  const handleDelete = () => {
    if (rowBusy) return;
    setConfirming(false);
    void onDelete(item.item_id, true)
      .then(() => onReview('emerald', `已移出仓库：${item.display_name}（同时解除部署）`))
      .catch((error: unknown) => onError(`移除 ${item.display_name} 失败：${errorText(error)}`));
  };

  return (
    <tr className={`align-top transition ${zeroRefs ? 'bg-white/[0.02]' : ''} hover:bg-white/[0.03]`}>
      <td className="px-4 py-3">
        <div className="flex min-w-0 items-start gap-2">
          <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border border-white/10 bg-[#20232A] text-[#949BA8]">
            {item.kind === 'pak' ? (
              <FileArchive className="size-3.5" />
            ) : (
              <FolderArchive className="size-3.5" />
            )}
          </span>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-xs font-medium text-[#ECEEF2]" title={item.display_name}>
                {item.display_name}
              </span>
              <span className="shrink-0 rounded border border-white/10 bg-white/[0.04] px-1.5 py-px text-[10px] font-medium text-[#949BA8]">
                {item.kind === 'pak' ? '.pak' : '非托管目录'}
              </span>
              {zeroRefs ? (
                <span className="shrink-0 rounded border border-[#E5A93B]/30 bg-[#E5A93B]/10 px-1.5 py-px text-[10px] font-medium text-[#E5A93B]">
                  零引用
                </span>
              ) : null}
            </div>
            <p className="truncate font-mono text-[11px] text-[#949BA8]" title={item.project_name}>
              {item.project_name || '—'}
            </p>
            <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-[#949BA8]/80 tabular-nums">
              <span>{formatSize(item.size_bytes)}</span>
              {item.ugc_id !== null ? <span>UGC {item.ugc_id}</span> : null}
              <span className="max-w-[12rem] truncate" title={item.source_filename}>
                {item.source_filename || '—'}
              </span>
            </p>
          </div>
        </div>
      </td>

      <td className="px-4 py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4 ${
              item.deployed
                ? 'border-[#3FB984]/30 bg-[#3FB984]/10 text-[#3FB984]'
                : 'border-[#E5A93B]/30 bg-[#E5A93B]/10 text-[#E5A93B]'
            }`}
          >
            <span className={`size-1.5 rounded-full ${item.deployed ? 'bg-[#3FB984]' : 'bg-[#E5A93B]'}`} />
            {item.deployed ? 'Vault 已部署' : '待自愈恢复'}
          </span>
          <CompatStatusBadge
            status={item.compat_status}
            validatedGameVersion={item.validated_game_version}
            validationError={item.validation_error}
          />
        </div>
        {item.deploy_path ? (
          <p
            className="mt-1 max-w-[14rem] truncate font-mono text-[10px] text-[#949BA8]/70"
            title={item.deploy_path}
          >
            {item.deploy_path}
          </p>
        ) : null}
      </td>

      <td className="px-4 py-3">
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            aria-expanded={expanded}
            className="inline-flex items-center gap-1 text-[11px] text-[#ECEEF2] tabular-nums transition hover:text-[#E86F51]"
          >
            {expanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
            存档 {saveRefs.length} / 预设 {presetRefs.length}
          </button>
          {expanded ? (
            <div className="max-w-[16rem] space-y-1 rounded-md border border-white/10 bg-[#111215]/60 px-2 py-1.5">
              <div>
                <p className="text-[10px] font-medium text-[#949BA8] tabular-nums">
                  存档 {saveRefs.length}
                </p>
                {saveRefs.length === 0 ? (
                  <p className="text-[10px] text-[#949BA8]/60">无</p>
                ) : (
                  <ul className="space-y-0.5">
                    {saveRefs.map((ref) => (
                      <li key={`s-${ref}`} className="truncate font-mono text-[10px] text-[#ECEEF2]/80" title={ref}>
                        {ref}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <p className="text-[10px] font-medium text-[#949BA8] tabular-nums">
                  预设 {presetRefs.length}
                </p>
                {presetRefs.length === 0 ? (
                  <p className="text-[10px] text-[#949BA8]/60">无</p>
                ) : (
                  <ul className="space-y-0.5">
                    {presetRefs.map((ref) => (
                      <li key={`p-${ref}`} className="truncate font-mono text-[10px] text-[#ECEEF2]/80" title={ref}>
                        {ref}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          ) : null}
        </div>
      </td>

      <td className="px-4 py-3">
        <div className="flex items-center gap-2">
          {savingState ? <Loader2 className="size-3 animate-spin text-[#949BA8]" /> : null}
          <ToggleSwitch
            checked={item.enabled}
            disabled={rowBusy}
            label={`${item.enabled ? '停用' : '启用'} ${item.display_name}`}
            onChange={handleToggle}
          />
        </div>
      </td>

      <td className="px-4 py-3">
        <input
          type="number"
          min={0}
          step={1}
          inputMode="numeric"
          value={orderDraft}
          disabled={rowBusy}
          aria-label={`${item.display_name} 的加载顺序`}
          onChange={(event) => setOrderDraft(event.target.value)}
          onBlur={commitOrder}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commitOrder();
              event.currentTarget.blur();
            } else if (event.key === 'Escape') {
              setOrderDraft(String(item.load_order));
              event.currentTarget.blur();
            }
          }}
          className={`${INPUT_CLASS} w-20 font-mono text-xs tabular-nums disabled:opacity-50`}
        />
      </td>

      <td className="px-4 py-3">
        {confirming ? (
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={handleDelete}
              disabled={rowBusy}
              className="inline-flex h-7 items-center justify-center gap-1 rounded-md bg-[#E05A5A] px-2 text-[11px] font-medium text-white transition hover:bg-[#E05A5A]/85 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {deleting ? <Loader2 className="size-3 animate-spin" /> : <Trash2 className="size-3" />}
              确认移出
            </button>
            <button type="button" onClick={() => setConfirming(false)} className={ACTION_BTN}>
              取消
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-end gap-1.5">
            <button type="button" onClick={handleDeploy} disabled={rowBusy} className={ACTION_BTN}>
              {deploying ? (
                <Loader2 className="size-3 animate-spin" />
              ) : (
                <RotateCcw className="size-3" />
              )}
              重新部署
            </button>
            <button
              type="button"
              onClick={() => setConfirming(true)}
              disabled={rowBusy}
              className={`${ACTION_BTN} text-[#E05A5A] hover:border-[#E05A5A]/40 hover:bg-[#E05A5A]/10`}
            >
              <Trash2 className="size-3" />
              移出仓库
            </button>
          </div>
        )}
      </td>
    </tr>
  );
}

export default function VaultPage({
  snapshot,
  busyAction,
  onUploadFile,
  onRestoreVault,
  onRescueManaged,
  onDeployItem,
  onDeleteItem,
  onUpdateModState,
  onCleanupOrphans,
}: VaultPageProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const [filter, setFilter] = useState<VaultFilter>('all');
  const [query, setQuery] = useState('');
  const [ugcDraft, setUgcDraft] = useState('');
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<{ tone: BannerTone; message: string } | null>(null);
  const [confirmingCleanup, setConfirmingCleanup] = useState(false);

  const restoring = busyAction === 'restore';
  const rescuing = busyAction === 'rescue';
  const cleaning = busyAction === CLEANUP_ACTION;
  const busy = busyAction !== null || uploading;

  const items = useMemo(
    () => [...snapshot.vault_items].sort(compareItems),
    [snapshot.vault_items],
  );

  const counts = useMemo(
    () => ({
      all: items.length,
      ingested: items.filter((item) => item.deployed).length,
      orphan: items.filter(isOrphan).length,
      pending: items.filter((item) => !item.deployed).length,
    }),
    [items],
  );

  const filtered = useMemo(
    () =>
      items.filter(
        (item) => matchesFilter(item, filter) && matchesQuery(item, query.trim().toLowerCase()),
      ),
    [items, filter, query],
  );

  const orphanBytes = useMemo(
    () => items.filter(isOrphan).reduce((sum, item) => sum + item.size_bytes, 0),
    [items],
  );

  const { health, paths } = snapshot;

  useEffect(() => {
    if (!review) return;
    const timer = window.setTimeout(() => setReview(null), 8000);
    return () => window.clearTimeout(timer);
  }, [review]);

  useEffect(() => {
    if (counts.orphan === 0) setConfirmingCleanup(false);
  }, [counts.orphan]);

  useEffect(() => {
    if (!confirmingCleanup) return;
    const timer = window.setTimeout(() => setConfirmingCleanup(false), 6000);
    return () => window.clearTimeout(timer);
  }, [confirmingCleanup]);

  const parsedUgc = (() => {
    const trimmed = ugcDraft.trim();
    if (trimmed.length === 0) return { ok: true as const, value: null };
    if (/^\d+$/.test(trimmed) && Number.isSafeInteger(Number(trimmed))) {
      return { ok: true as const, value: Number(trimmed) };
    }
    return { ok: false as const, value: null };
  })();

  const handleFiles = async (files: File[]) => {
    if (files.length === 0) return;
    const accepted = files.filter((file) => hasAcceptedExtension(file.name));
    const rejected = files.filter((file) => !hasAcceptedExtension(file.name));
    const binding = files.length === 1 && parsedUgc.ok ? parsedUgc.value : null;
    setError(null);
    setReview(null);
    setUploading(true);
    let succeeded = 0;
    const failures: string[] = [];
    try {
      for (const file of accepted) {
        try {
          await onUploadFile(file, binding);
          succeeded += 1;
        } catch (cause) {
          failures.push(`${file.name}：${errorText(cause)}`);
        }
      }
    } finally {
      setUploading(false);
    }
    const parts: string[] = [];
    if (succeeded > 0) parts.push(`已入库 ${succeeded} 个文件`);
    if (rejected.length > 0) parts.push(`跳过 ${rejected.length} 个非 .zip/.pak 文件`);
    const message = parts.length > 0 ? parts.join('，') : '未处理任何文件';
    if (failures.length > 0) {
      setReview({ tone: 'rose', message: `${message}；失败 ${failures.length} 个：${failures.join('；')}` });
    } else if (succeeded > 0) {
      setReview({
        tone: 'emerald',
        message: binding !== null ? `${message}，已绑定 UGC ${binding}` : `${message}，已自动绑定 UGC ID`,
      });
      setUgcDraft('');
    } else {
      setReview({ tone: 'rose', message });
    }
  };

  const handleDragEnter = (event: ReactDragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (busy) return;
    dragDepth.current += 1;
    setDragging(true);
  };

  const handleDragOver = (event: ReactDragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (!busy) event.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (event: ReactDragEvent<HTMLDivElement>) => {
    event.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };

  const handleDrop = (event: ReactDragEvent<HTMLDivElement>) => {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    if (busy) return;
    const dataTransfer = event.dataTransfer;
    void collectDroppedFiles(dataTransfer)
      .then((files) => handleFiles(files))
      .catch(() => {
        setUploading(false);
        setError('读取拖入文件失败，请改用点击选择');
      });
  };

  const handleRestore = () => {
    if (busy) return;
    setError(null);
    void onRestoreVault().catch((cause: unknown) => setError(`自愈恢复失败：${errorText(cause)}`));
  };

  const handleRescue = () => {
    if (busy) return;
    setError(null);
    void onRescueManaged().catch((cause: unknown) => setError(`抢救 88849 失败：${errorText(cause)}`));
  };

  const handleCleanupOrphans = () => {
    if (busy) return;
    setConfirmingCleanup(false);
    setError(null);
    setReview(null);
    void onCleanupOrphans()
      .then((result: OrphanCleanupResult) => {
        const parts = [
          `已清理 ${result.removed_count} 个零引用孤儿，释放 ${formatSize(result.freed_bytes)}`,
        ];
        if (result.skipped_referenced.length > 0) {
          parts.push(`跳过 ${result.skipped_referenced.length} 个仍被引用的条目`);
        }
        setReview({ tone: 'review', message: parts.join('；') });
      })
      .catch((cause: unknown) => {
        setError(`批量清理孤儿失败：${errorText(cause)}`);
      });
  };

  return (
    <div className="space-y-4">
      <section
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`${CARD} relative flex flex-col items-center gap-3 border-dashed px-6 py-8 text-center transition ${
          dragging ? 'border-[#E86F51]/60 bg-[#E86F51]/10' : 'hover:border-white/20'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".zip,.pak"
          multiple
          tabIndex={-1}
          aria-hidden="true"
          className="hidden"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = '';
            void handleFiles(files);
          }}
        />
        <span
          className={`flex size-11 items-center justify-center rounded-full border transition ${
            dragging
              ? 'border-[#E86F51]/50 bg-[#E86F51]/15 text-[#E86F51]'
              : 'border-white/10 bg-[#20232A] text-[#949BA8]'
          }`}
        >
          {uploading ? (
            <Loader2 className="size-5 animate-spin" />
          ) : (
            <CloudUpload className="size-5" />
          )}
        </span>
        <div className="space-y-1">
          <p className="text-sm font-semibold text-[#ECEEF2]">
            {dragging
              ? '松开即可入库到 Vault'
              : uploading
                ? '正在入库…'
                : '拖拽 .zip / .pak 到此处，或点击选择文件'}
          </p>
          <p className="text-[11px] text-[#949BA8]">
            支持批量与文件夹拖入；按文件内的 ModInfo.json / project_name 自动匹配 UGC ID
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={busy}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-[#E86F51] px-3 text-xs font-medium text-white transition hover:bg-[#D85E40] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <FolderOpen className="size-3.5" />
            选择文件
          </button>
          <label className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#20232A] px-2">
            <Hash className="size-3.5 text-[#949BA8]" />
            <span className="text-[11px] text-[#949BA8]">UGC ID</span>
            <input
              type="text"
              inputMode="numeric"
              value={ugcDraft}
              disabled={uploading}
              onChange={(event) => setUgcDraft(event.target.value.replace(/[^\d]/g, ''))}
              placeholder="可选"
              aria-label="手动绑定 UGC ID"
              className="h-8 w-24 bg-transparent font-mono text-xs text-[#ECEEF2] tabular-nums outline-none placeholder:text-[#949BA8]/70"
            />
          </label>
        </div>
        <p className="text-[10px] text-[#949BA8]/70">
          单文件上传时使用手动 UGC ID；批量或留空时自动识别
        </p>
      </section>

      {error ? (
        <ReviewBanner tone="rose" text={error} action={{ label: '关闭', onClick: () => setError(null) }} />
      ) : null}
      {review ? (
        <ReviewBanner
          tone={review.tone}
          text={review.message}
          action={{ label: '关闭', onClick: () => setReview(null) }}
        />
      ) : null}

      <section className={`${CARD} flex flex-col gap-3 p-3 lg:flex-row lg:items-center lg:justify-between`}>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleRestore}
            disabled={busy}
            className="inline-flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[#E86F51] px-3 text-xs font-medium text-white transition hover:bg-[#D85E40] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {restoring ? <RefreshCw className="size-3.5 animate-spin" /> : <ArchiveRestore className="size-3.5" />}
            一键自愈恢复 Vault
          </button>
          <button
            type="button"
            onClick={handleRescue}
            disabled={busy}
            className="inline-flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-white/10 bg-[#20232A] px-3 text-xs font-medium text-[#ECEEF2] transition hover:border-white/20 hover:bg-[#262A32] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {rescuing ? (
              <RefreshCw className="size-3.5 animate-spin" />
            ) : (
              <LifeBuoy className="size-3.5" />
            )}
            从 Mods\88849 抢救入库
          </button>
          {counts.orphan > 0 ? (
            confirmingCleanup ? (
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label="确认批量清理孤儿">
                <button
                  type="button"
                  onClick={handleCleanupOrphans}
                  disabled={busy}
                  className="inline-flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[#E05A5A] px-3 text-xs font-medium text-white transition hover:bg-[#E05A5A]/85 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {cleaning ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                  确认批量清理 {counts.orphan} 项
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingCleanup(false)}
                  className="inline-flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-white/10 bg-[#20232A] px-3 text-xs font-medium text-[#ECEEF2] transition hover:border-white/20 hover:bg-[#262A32]"
                >
                  取消
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  if (busy) return;
                  setConfirmingCleanup(true);
                }}
                disabled={busy}
                className="inline-flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-[#E05A5A]/40 bg-[#E05A5A]/10 px-3 text-xs font-medium text-[#E05A5A] transition hover:border-[#E05A5A]/60 hover:bg-[#E05A5A]/15 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Eraser className="size-3.5" />
                清理孤儿 Mod ({counts.orphan} · {formatSize(orphanBytes)})
              </button>
            )
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#949BA8] tabular-nums">
          <span>
            已部署 <span className="text-[#3FB984]">{health.vault_deployed}</span> / {health.vault_total}
          </span>
          <span>
            待自愈{' '}
            <span className={health.vault_drift_count > 0 ? 'text-[#E5A93B]' : ''}>
              {health.vault_drift_count}
            </span>
          </span>
          <span>
            88849 高危{' '}
            <span className={health.managed_at_risk_count > 0 ? 'text-[#E05A5A]' : ''}>
              {health.managed_at_risk_count}
            </span>
          </span>
        </div>
      </section>

      {!paths.cfcore_exists ? (
        <div className="flex items-start gap-2 rounded-xl border border-[#E5A93B]/30 bg-[#E5A93B]/10 px-4 py-2.5 text-xs text-[#E5A93B]">
          <ShieldAlert className="mt-px size-3.5 shrink-0" />
          <span>
            未检测到 88849 CF Core 目录，抢救入库可能无可用来源，请先在设置中确认路径。
          </span>
        </div>
      ) : null}

      <section className={`${CARD} flex flex-col gap-3 p-3 lg:flex-row lg:items-center lg:justify-between`}>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Vault 筛选">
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
            placeholder="搜索名称 / project_name / 文件名"
            aria-label="搜索 Vault 条目"
            className="h-9 w-full rounded-lg border border-white/10 bg-[#20232A] pl-9 pr-9 text-sm text-[#ECEEF2] outline-none transition placeholder:text-[#949BA8]/70 focus:border-[#E86F51]/60 focus:ring-2 focus:ring-[#E86F51]/20"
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

      {items.length === 0 ? (
        <div className={`${CARD} flex flex-col items-center gap-3 px-6 py-14 text-center`}>
          <span className="flex size-12 items-center justify-center rounded-full border border-white/10 bg-[#20232A] text-[#949BA8]">
            <PackageOpen className="size-6" />
          </span>
          <div className="space-y-1">
            <p className="text-sm font-semibold text-[#ECEEF2]">Vault 仓库为空</p>
            <p className="text-xs text-[#949BA8]">拖入 .zip / .pak 入库，或从 Mods\88849 抢救现有 Mod</p>
          </div>
        </div>
      ) : filtered.length === 0 ? (
        <div className={`${CARD} flex flex-col items-center gap-3 px-6 py-12 text-center`}>
          <Search className="size-6 text-[#949BA8]" />
          <p className="text-sm text-[#ECEEF2]">没有匹配的 Vault 条目</p>
          <button
            type="button"
            onClick={() => {
              setFilter('all');
              setQuery('');
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/10 bg-[#20232A] px-3 text-xs font-medium text-[#ECEEF2] transition hover:border-white/20"
          >
            <X className="size-3.5" />
            清除筛选
          </button>
        </div>
      ) : (
        <section className={`${CARD} overflow-hidden`}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] border-collapse text-left">
              <thead>
                <tr className="border-b border-white/10 text-[11px] font-medium text-[#949BA8]">
                  <th scope="col" className="px-4 py-2 font-medium">条目</th>
                  <th scope="col" className="px-4 py-2 font-medium">状态</th>
                  <th scope="col" className="px-4 py-2 font-medium">反向引用</th>
                  <th scope="col" className="px-4 py-2 font-medium">启用</th>
                  <th scope="col" className="px-4 py-2 font-medium">加载顺序</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {filtered.map((item) => (
                  <VaultRow
                    key={item.item_id}
                    item={item}
                    busyAction={busyAction}
                    onDeploy={onDeployItem}
                    onDelete={onDeleteItem}
                    onUpdateState={onUpdateModState}
                    onError={(message) => setError(message)}
                    onReview={(tone, message) => setReview({ tone, message })}
                  />
                ))}
              </tbody>
            </table>
          </div>
          <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 px-4 py-2.5 text-[11px] text-[#949BA8] tabular-nums">
            <span>
              显示 {filtered.length} / {items.length} 条
            </span>
            <span>
              零引用 {counts.orphan} · 待恢复 {counts.pending}
            </span>
          </footer>
        </section>
      )}
    </div>
  );
}
