import { useCallback, useEffect, useRef, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  AlertCircle,
  CheckCircle2,
  Compass,
  Images,
  Layers,
  LayoutDashboard,
  Loader2,
  Menu,
  PackageOpen,
  RefreshCw,
  ScanLine,
  Settings,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  addWatcherHint,
  applyProfile,
  captureProfile,
  cleanupOrphans,
  createModstateBackup,
  createProfile,
  deleteProfile,
  deleteVaultItem,
  deployVaultItem,
  getDownloadStatus,
  getScan,
  getWatcherStatus,
  listBackups,
  listProfiles,
  patchModState,
  refreshScan,
  rescueManagedMods,
  restoreVault,
  scanWatcherNow,
  startDownloads,
  syncCurseForge,
  toggleWatcher,
  uploadVaultFile,
} from './api';
import { SettingsModal } from './components/SettingsModal';
import CanvasGalleryPage from './pages/CanvasGalleryPage';
import MissingCenterPage from './pages/MissingCenterPage';
import OverviewPage from './pages/OverviewPage';
import ProfilesPage from './pages/ProfilesPage';
import SaveInspectorPage from './pages/SaveInspectorPage';
import VaultPage from './pages/VaultPage';
import type {
  BackupRecord,
  DownloadStatusResponse,
  ModProfileRecord,
  ModRecord,
  OrphanCleanupResult,
  ProfileCreateRequest,
  ScanSnapshot,
  WatcherStatus,
} from './types';

type TabId = 'overview' | 'saves' | 'gallery' | 'missing' | 'vault' | 'profiles';

interface Toast {
  id: number;
  kind: 'success' | 'error' | 'info';
  message: string;
}

interface NavItem {
  id: TabId;
  label: string;
  hint: string;
  icon: LucideIcon;
  count: (snapshot: ScanSnapshot) => number | null;
}

const NAV_ITEMS: NavItem[] = [
  {
    id: 'overview',
    label: '总览与体检',
    hint: '健康摘要',
    icon: LayoutDashboard,
    count: () => null,
  },
  {
    id: 'saves',
    label: '主存档资产',
    hint: '存档 Mod 清单',
    icon: ScanLine,
    count: (snapshot) => snapshot.health.main_save_total_mods,
  },
  {
    id: 'gallery',
    label: 'Canvas 画廊',
    hint: '预设与依赖',
    icon: Images,
    count: (snapshot) => snapshot.health.total_presets,
  },
  {
    id: 'missing',
    label: '缺失补齐',
    hint: 'CurseForge 缺失',
    icon: ShieldAlert,
    count: (snapshot) => snapshot.health.missing_cf_mods,
  },
  {
    id: 'vault',
    label: 'Vault 仓库',
    hint: '防清空备份',
    icon: PackageOpen,
    count: (snapshot) => snapshot.health.vault_total,
  },
  {
    id: 'profiles',
    label: '配置集',
    hint: 'modstate 方案',
    icon: Layers,
    count: () => null,
  },
];

const TOAST_TONES: Record<Toast['kind'], string> = {
  success: 'border-[#3FB984]/30 text-[#3FB984]',
  error: 'border-[#E05A5A]/30 text-[#E05A5A]',
  info: 'border-white/10 text-[#ECEEF2]',
};

const POLL_INTERVAL_MS = 2500;

function errorText(error: unknown): string {
  return error instanceof Error && error.message.length > 0 ? error.message : '未知错误';
}

function isTabId(value: string | null): value is TabId {
  return value !== null && NAV_ITEMS.some((item) => item.id === value);
}

function hashTab(): string | null {
  return window.location.hash.replace(/^#\/?/, '');
}

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('zh-CN', { hour12: false });
}

function ToastIcon({ kind }: { kind: Toast['kind'] }) {
  if (kind === 'success') return <CheckCircle2 className="mt-px size-4 shrink-0" />;
  if (kind === 'error') return <AlertCircle className="mt-px size-4 shrink-0" />;
  return <Compass className="mt-px size-4 shrink-0 text-[#E86F51]" />;
}

function ToastStack({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: number) => void }) {
  if (toasts.length === 0) return null;
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed right-4 top-4 z-40 flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role={toast.kind === 'error' ? 'alert' : 'status'}
          className={`pointer-events-auto flex items-start gap-2.5 rounded-xl border bg-[#181A1F] px-3.5 py-2.5 text-xs shadow-2xl shadow-black/50 ${TOAST_TONES[toast.kind]}`}
        >
          <ToastIcon kind={toast.kind} />
          <span className="min-w-0 flex-1 break-words leading-5">{toast.message}</span>
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            aria-label="关闭提示"
            className="rounded p-0.5 text-[#949BA8] transition hover:text-[#ECEEF2]"
          >
            <X className="size-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}

function BrandMark() {
  return (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[#E86F51] text-white">
      <ShieldCheck className="size-4.5" />
    </span>
  );
}

function SkeletonBlock({ className }: { className: string }) {
  return <div className={`animate-pulse rounded-lg bg-white/[0.06] ${className}`} />;
}

function LoadingShell() {
  return (
    <div className="flex min-h-dvh bg-[#111215] text-[#ECEEF2]">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-white/10 bg-[#181A1F] p-4 md:flex">
        <div className="flex items-center gap-2.5">
          <SkeletonBlock className="size-8" />
          <SkeletonBlock className="h-3.5 w-32" />
        </div>
        <div className="mt-8 space-y-2">
          {[0, 1, 2, 3, 4, 5].map((index) => (
            <SkeletonBlock key={index} className="h-9 w-full" />
          ))}
        </div>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col">
        <div className="border-b border-white/10 bg-[#181A1F]/60 px-6 py-4">
          <div className="flex items-center gap-2 text-sm text-[#949BA8]">
            <Loader2 className="size-4 animate-spin text-[#E86F51]" />
            正在读取本地扫描结果
          </div>
        </div>
        <div className="space-y-4 p-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((index) => (
              <SkeletonBlock key={index} className="h-32" />
            ))}
          </div>
          <SkeletonBlock className="h-10" />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <SkeletonBlock className="h-64" />
            <SkeletonBlock className="h-64" />
          </div>
        </div>
      </main>
    </div>
  );
}

function ErrorShell({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-[#111215] px-4 text-[#ECEEF2]">
      <div className="w-full max-w-md rounded-xl border border-white/10 bg-[#181A1F] p-6">
        <div className="flex items-start gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-[#E05A5A]/30 bg-[#E05A5A]/10 text-[#E05A5A]">
            <AlertCircle className="size-4.5" />
          </span>
          <div className="min-w-0 space-y-1">
            <h1 className="text-sm font-semibold">无法连接本地后端</h1>
            <p className="text-xs leading-5 text-[#949BA8]">
              请确认 inZOI Mod Manager 服务已启动，然后重试。
            </p>
            <p className="break-all font-mono text-[11px] text-[#E05A5A]">{message}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onRetry}
          className="mt-5 inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-[#E86F51] px-4 text-sm font-medium text-white transition hover:bg-[#D85E40]"
        >
          <RefreshCw className="size-4" />
          重试连接
        </button>
      </div>
    </div>
  );
}

export default function App() {
  const [tab, setTab] = useState<TabId>(() => {
    const fromHash = hashTab();
    return isTabId(fromHash) ? fromHash : 'overview';
  });
  const [snapshot, setSnapshot] = useState<ScanSnapshot | null>(null);
  const [initialError, setInitialError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [watcherStatus, setWatcherStatus] = useState<WatcherStatus | null>(null);
  const [downloadStatus, setDownloadStatus] = useState<DownloadStatusResponse | null>(null);
  const [profiles, setProfiles] = useState<ModProfileRecord[]>([]);
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const toastSeq = useRef(0);
  const toastTimers = useRef<number[]>([]);
  const prevIngestedCount = useRef(0);
  const batchWasRunning = useRef(false);

  useEffect(() => {
    const timers = toastTimers.current;
    return () => {
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      const next = hashTab();
      if (isTabId(next)) setTab(next);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const pushToast = useCallback((kind: Toast['kind'], message: string) => {
    toastSeq.current += 1;
    const id = toastSeq.current;
    setToasts((current) => [...current.slice(-3), { id, kind, message }]);
    const timer = window.setTimeout(() => {
      setToasts((current) => current.filter((toast) => toast.id !== id));
    }, kind === 'error' ? 9000 : 5000);
    toastTimers.current.push(timer);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const navigate = useCallback((next: TabId) => {
    setTab(next);
    setNavOpen(false);
    const nextHash = `#/${next}`;
    if (window.location.hash !== nextHash) window.location.hash = nextHash;
  }, []);

  const loadInitial = useCallback(async () => {
    setLoading(true);
    setInitialError(null);
    try {
      const data = await getScan();
      setSnapshot(data);
    } catch (error) {
      setInitialError(errorText(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  const resync = useCallback(async () => {
    try {
      const data = await getScan();
      setSnapshot(data);
    } catch (error) {
      pushToast('error', `刷新扫描结果失败：${errorText(error)}`);
    }
  }, [pushToast]);

  const loadAuxData = useCallback(async () => {
    const [watcher, download, profileList, backupList] = await Promise.allSettled([
      getWatcherStatus(),
      getDownloadStatus(),
      listProfiles(),
      listBackups(),
    ]);
    if (watcher.status === 'fulfilled') {
      prevIngestedCount.current = watcher.value.ingested_count;
      setWatcherStatus(watcher.value);
    }
    if (download.status === 'fulfilled') {
      batchWasRunning.current = download.value.running === true;
      setDownloadStatus(download.value);
    }
    if (profileList.status === 'fulfilled') setProfiles(profileList.value);
    if (backupList.status === 'fulfilled') setBackups(backupList.value);
  }, []);

  useEffect(() => {
    void loadAuxData();
  }, [loadAuxData]);

  useEffect(() => {
    const watcherRunning = watcherStatus?.running === true;
    const downloadsRunning = downloadStatus?.running === true;
    if (!watcherRunning && !downloadsRunning) return;
    let cancelled = false;
    let active = false;

    const poll = async () => {
      if (cancelled || active || document.visibilityState === 'hidden') return;
      active = true;
      try {
        if (watcherRunning) {
          const watcher = await getWatcherStatus().catch(() => null);
          if (watcher !== null && !cancelled) {
            const previous = prevIngestedCount.current;
            setWatcherStatus(watcher);
            prevIngestedCount.current = watcher.ingested_count;
            if (watcher.ingested_count > previous) {
              pushToast('success', 'Downloads 监听已自动入库新 Mod');
              await resync();
            }
          }
        }
        if (downloadsRunning) {
          const download = await getDownloadStatus().catch(() => null);
          if (download !== null && !cancelled) {
            const wasRunning = batchWasRunning.current;
            setDownloadStatus(download);
            batchWasRunning.current = download.running === true;
            if (wasRunning && !download.running && download.batch !== null) {
              const { completed, failed, skipped } = download.batch;
              pushToast('success', `下载任务完成：成功 ${completed}，失败 ${failed}，跳过 ${skipped}`);
              await resync();
            }
          }
        }
      } finally {
        active = false;
      }
    };

    const timer = window.setInterval(() => {
      void poll();
    }, POLL_INTERVAL_MS);
    void poll();

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void poll();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [watcherStatus?.running, downloadStatus?.running, pushToast, resync]);

  const withBusy = useCallback(
    async (key: string, task: () => Promise<void>) => {
      setBusyAction(key);
      try {
        await task();
      } catch (error) {
        pushToast('error', errorText(error));
        throw error;
      } finally {
        setBusyAction(null);
      }
    },
    [pushToast],
  );

  const handleRefreshScan = useCallback(async () => {
    if (busyAction !== null) return;
    await withBusy('refresh', async () => {
      const data = await refreshScan();
      setSnapshot(data);
      void loadAuxData();
      pushToast('success', `扫描完成：${data.mods.length} 个 Mod · ${data.vault_items.length} 个 Vault 条目`);
    }).catch(() => undefined);
  }, [busyAction, loadAuxData, pushToast, withBusy]);

  const handleRestoreVault = useCallback(async () => {
    if (busyAction !== null) return;
    await withBusy('restore', async () => {
      const result = await restoreVault();
      await resync();
      await listBackups()
        .then(setBackups)
        .catch(() => undefined);
      const backup = result.backup_path
        ? ` · modstate 备份 ${result.backup_path.split(/[\\/]/).pop() ?? result.backup_path}`
        : '';
      pushToast(
        'success',
        `Vault 自愈完成：恢复 ${result.restored_count} 项，已就绪 ${result.already_ok_count} 项${backup}`,
      );
    }).catch(() => undefined);
  }, [busyAction, pushToast, resync, withBusy]);

  const handleRescueManaged = useCallback(async () => {
    if (busyAction !== null) return;
    await withBusy('rescue', async () => {
      const result = await rescueManagedMods();
      await resync();
      pushToast(
        result.rescued_count > 0 ? 'success' : 'info',
        `88849 抢救完成：入库 ${result.rescued_count} 项，跳过 ${result.skipped_count} 项`,
      );
    }).catch(() => undefined);
  }, [busyAction, pushToast, resync, withBusy]);

  const handleBackupModstate = useCallback(async () => {
    if (busyAction !== null) return;
    await withBusy('backup', async () => {
      const backup = await createModstateBackup();
      const next = await listBackups().catch(() => null);
      if (next !== null) setBackups(next);
      pushToast('success', `modstate.json 已备份：${backup.filename}`);
    });
  }, [busyAction, pushToast, withBusy]);

  const handleSyncCurseForge = useCallback(
    async (forceRefresh?: boolean) => {
      if (busyAction !== null) return;
      await withBusy('sync-curseforge', async () => {
        const result = await syncCurseForge(undefined, forceRefresh === true);
        await resync();
        const base = `CurseForge 同步：共 ${result.requested} 个，API ${result.fetched_from_api} 个，降级 ${result.used_fallback} 个`;
        if (!result.api_key_configured) {
          pushToast('info', `${base} · 未配置 API Key，使用本地元数据`);
        } else if (result.error) {
          pushToast('error', `${base} · ${result.error}`);
        } else {
          pushToast('success', base);
        }
      }).catch(() => undefined);
    },
    [busyAction, pushToast, resync, withBusy],
  );

  const handleUploadFile = useCallback(
    async (file: File, ugcId?: number | null) => {
      await withBusy(`upload:${file.name}`, async () => {
        const item = await uploadVaultFile(file, ugcId, undefined);
        await resync();
        pushToast(
          'success',
          `已入库 Vault：${item.display_name}${item.ugc_id !== null ? `（UGC ${item.ugc_id}）` : ''}`,
        );
      });
    },
    [pushToast, resync, withBusy],
  );

  const handleUploadForMod = useCallback(
    async (file: File, ugcId: number | null, displayName: string) => {
      if (busyAction !== null) return;
      await withBusy('upload', async () => {
        const item = await uploadVaultFile(file, ugcId, displayName);
        await resync();
        pushToast(
          'success',
          ugcId !== null
            ? `${item.display_name} 已绑定 UGC ${ugcId} 并入库 Vault`
            : `${item.display_name} 已入库 Vault（未提供 UGC ID）`,
        );
      });
    },
    [busyAction, pushToast, resync, withBusy],
  );

  const handleDeployItem = useCallback(
    async (itemId: string) => {
      await withBusy(`deploy:${itemId}`, async () => {
        const item = await deployVaultItem(itemId);
        await resync();
        pushToast('success', `已重新部署：${item.display_name}`);
      });
    },
    [pushToast, resync, withBusy],
  );

  const handleDeleteItem = useCallback(
    async (itemId: string, undeploy: boolean) => {
      await withBusy(`delete:${itemId}`, async () => {
        await deleteVaultItem(itemId, undeploy);
        await resync();
        pushToast('success', undeploy ? 'Vault 条目已移出并解除部署' : 'Vault 条目已移出');
      });
    },
    [pushToast, resync, withBusy],
  );

  const handleUpdateModState = useCallback(
    async (projectName: string, patch: { enabled?: boolean; load_order?: number }) => {
      await withBusy(`state:${projectName}`, async () => {
        const result = await patchModState(projectName, patch);
        await resync();
        const detail =
          patch.enabled !== undefined && patch.load_order === undefined
            ? `${result.project_name} 已${result.enabled ? '启用' : '停用'}`
            : patch.load_order !== undefined && patch.enabled === undefined
              ? `${result.project_name} 加载顺序调整为 ${result.load_order}`
              : `${result.project_name} 已更新（${result.enabled ? '启用' : '停用'} · 顺序 ${result.load_order}）`;
        pushToast('success', detail);
      });
    },
    [pushToast, resync, withBusy],
  );

  const handleToggleMod = useCallback(
    async (projectName: string, enabled: boolean) => {
      await patchModState(projectName, { enabled });
      await resync();
    },
    [resync],
  );

  const handleStartDownloads = useCallback(
    async (modIds?: number[]) => {
      await withBusy('start-downloads', async () => {
        const batch = await startDownloads(modIds);
        setDownloadStatus({ running: batch.running, batch });
        batchWasRunning.current = batch.running === true;
        if (batch.running) {
          if (batch.total > 0) pushToast('info', '已启动多线程下载任务');
        } else if (batch.total === 0) {
          pushToast('info', '当前没有可直链下载的缺失 Mod');
        } else {
          pushToast(
            'success',
            `已完成 ${batch.completed}，失败 ${batch.failed}，跳过 ${batch.skipped}`,
          );
        }
        if (!batch.running || batch.total === 0) {
          await resync();
        }
      });
    },
    [pushToast, resync, withBusy],
  );

  const handleToggleWatcher = useCallback(
    async (enabled: boolean) => {
      await withBusy('toggle-watcher', async () => {
        const next = await toggleWatcher(enabled);
        prevIngestedCount.current = next.ingested_count;
        setWatcherStatus(next);
        pushToast(
          next.running ? 'success' : 'info',
          next.running ? 'Downloads 目录监听已开启' : 'Downloads 目录监听已关闭',
        );
      });
    },
    [pushToast, withBusy],
  );

  const handleScanWatcherNow = useCallback(async () => {
    await withBusy('scan-watcher', async () => {
      const next = await scanWatcherNow();
      const previous = prevIngestedCount.current;
      prevIngestedCount.current = next.ingested_count;
      setWatcherStatus(next);
      const added = Math.max(0, next.ingested_count - previous);
      if (added > 0) await resync();
      pushToast(added > 0 ? 'success' : 'info', `监听扫描完成：新入库 ${added} 个 Mod`);
    });
  }, [pushToast, resync, withBusy]);

  const handleRegisterWatcherHint = useCallback(
    (mod: ModRecord) => {
      if (mod.ugc_id === null) {
        pushToast('info', '该 Mod 缺少 UGC ID，无法登记监听提示');
        return;
      }
      void addWatcherHint({
        ugc_id: mod.ugc_id,
        display_name: mod.name,
        filename: mod.latest_file_name ?? '',
        project_name: mod.project_name ?? '',
      })
        .then(() => {
          pushToast('info', `已登记监听提示：${mod.name}`);
          return getWatcherStatus().then(setWatcherStatus);
        })
        .catch((error: unknown) => {
          pushToast('error', `登记监听提示失败：${errorText(error)}`);
        });
    },
    [pushToast],
  );

  const handleCleanupOrphans = useCallback(async (): Promise<OrphanCleanupResult> => {
    setBusyAction('cleanup-orphans');
    try {
      const result = await cleanupOrphans({ undeploy: true, dry_run: false });
      await resync();
      pushToast('success', `已清理 ${result.removed_count} 个零引用孤儿`);
      return result;
    } catch (error) {
      pushToast('error', errorText(error));
      throw error;
    } finally {
      setBusyAction(null);
    }
  }, [pushToast, resync]);

  const handleCreateProfile = useCallback(
    async (req: ProfileCreateRequest) => {
      await withBusy('profile-create', async () => {
        const profile = await createProfile(req);
        const nextProfiles = await listProfiles().catch(() => null);
        if (nextProfiles !== null) setProfiles(nextProfiles);
        await resync();
        pushToast('success', `已创建配置集：${profile.name}`);
      });
    },
    [pushToast, resync, withBusy],
  );

  const handleCaptureProfile = useCallback(
    async (profileId: string) => {
      await withBusy(`profile-capture:${profileId}`, async () => {
        const profile = await captureProfile(profileId);
        setProfiles((current) =>
          current.map((item) => (item.profile_id === profile.profile_id ? profile : item)),
        );
        await resync();
        pushToast('success', `已更新配置集：${profile.name}`);
      });
    },
    [pushToast, resync, withBusy],
  );

  const handleApplyProfile = useCallback(
    async (profileId: string) => {
      await withBusy(`profile-apply:${profileId}`, async () => {
        const result = await applyProfile(profileId);
        const next = await listProfiles().catch(() => null);
        if (next !== null) setProfiles(next);
        await listBackups()
          .then(setBackups)
          .catch(() => undefined);
        await resync();
        pushToast('success', `已应用配置集：${result.name}（${result.enabled_mods} 个 Mod 启用）`);
      });
    },
    [pushToast, resync, withBusy],
  );

  const handleDeleteProfile = useCallback(
    async (profileId: string) => {
      await withBusy(`profile-delete:${profileId}`, async () => {
        const target = profiles.find((item) => item.profile_id === profileId);
        await deleteProfile(profileId);
        setProfiles((current) => current.filter((item) => item.profile_id !== profileId));
        pushToast('success', `已删除配置集：${target?.name ?? profileId}`);
      });
    },
    [profiles, pushToast, withBusy],
  );

  const handleRefreshProfiles = useCallback(async () => {
    await withBusy('profiles-refresh', async () => {
      const [nextProfiles, nextBackups] = await Promise.all([listProfiles(), listBackups()]);
      setProfiles(nextProfiles);
      setBackups(nextBackups);
      await resync();
      pushToast('success', `已刷新：${nextProfiles.length} 个配置集 · ${nextBackups.length} 份备份`);
    });
  }, [pushToast, resync, withBusy]);

  const handleSettingsSaved = useCallback(() => {
    pushToast('success', '设置已保存，正在重新扫描');
    void refreshScan()
      .then((data) => {
        setSnapshot(data);
        void loadAuxData();
      })
      .catch((error: unknown) => pushToast('error', `重新扫描失败：${errorText(error)}`));
  }, [loadAuxData, pushToast]);

  if (loading && snapshot === null) return <LoadingShell />;
  if (initialError !== null && snapshot === null) {
    return <ErrorShell message={initialError} onRetry={() => void loadInitial()} />;
  }
  if (snapshot === null) return <LoadingShell />;

  const refreshing = busyAction === 'refresh';
  const activeItem = NAV_ITEMS.find((item) => item.id === tab) ?? NAV_ITEMS[0];
  const downloadsRunning = downloadStatus?.running === true;
  const watcherRunning = watcherStatus?.running === true;

  const navList = (compact: boolean) => (
    <nav aria-label="主导航" className="space-y-1">
      {NAV_ITEMS.map((item) => {
        const active = item.id === tab;
        const count = item.count(snapshot);
        const Icon = item.icon;
        const danger = item.id === 'missing' && count !== null && count > 0;
        return (
          <button
            key={item.id}
            type="button"
            aria-current={active ? 'page' : undefined}
            onClick={() => navigate(item.id)}
            title={compact ? item.label : undefined}
            className={`flex w-full items-center gap-2.5 rounded-lg border text-left transition ${
              compact ? 'h-10 justify-center px-0' : 'px-2.5 py-2'
            } ${
              active
                ? 'border-[#E86F51]/30 bg-[#E86F51]/10 text-[#ECEEF2]'
                : 'border-transparent text-[#949BA8] hover:bg-white/[0.04] hover:text-[#ECEEF2]'
            }`}
          >
            <Icon className={`size-4 shrink-0 ${active ? 'text-[#E86F51]' : ''}`} />
            {compact ? null : (
              <>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium">{item.label}</span>
                  <span className="block truncate text-[10px] text-[#949BA8]/80">{item.hint}</span>
                </span>
                {item.id === 'profiles' && profiles.length > 0 ? (
                  <span
                    className={`shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold tabular-nums ${
                      active ? 'bg-[#E86F51]/20 text-[#E86F51]' : 'bg-white/[0.06] text-[#949BA8]'
                    }`}
                  >
                    {profiles.length}
                  </span>
                ) : count !== null ? (
                  <span
                    className={`shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold tabular-nums ${
                      danger
                        ? 'bg-[#E05A5A]/15 text-[#E05A5A]'
                        : active
                          ? 'bg-[#E86F51]/20 text-[#E86F51]'
                          : 'bg-white/[0.06] text-[#949BA8]'
                    }`}
                  >
                    {count}
                  </span>
                ) : null}
              </>
            )}
          </button>
        );
      })}
    </nav>
  );

  const sidebarFooter = (compact: boolean) => (
    <div className={compact ? 'space-y-1.5' : 'space-y-2'}>
      <button
        type="button"
        onClick={() => void handleRefreshScan()}
        disabled={busyAction !== null}
        title="重新扫描"
        className={`flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#E86F51] text-xs font-medium text-white transition hover:bg-[#D85E40] disabled:cursor-not-allowed disabled:opacity-50 ${
          compact ? 'h-9' : 'h-8'
        }`}
      >
        {refreshing ? (
          <RefreshCw className="size-3.5 animate-spin" />
        ) : (
          <RefreshCw className="size-3.5" />
        )}
        {compact ? null : '重新扫描'}
      </button>
      <button
        type="button"
        onClick={() => setSettingsOpen(true)}
        title="设置"
        className={`flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#20232A] text-xs font-medium text-[#ECEEF2] transition hover:border-white/20 hover:bg-[#262A32] ${
          compact ? 'h-9' : 'h-8'
        }`}
      >
        <Settings className="size-3.5" />
        {compact ? null : '设置'}
      </button>
      {compact ? null : (
        <p className="pt-1 text-[10px] leading-4 text-[#949BA8]/80">
          上次扫描
          <span className="block tabular-nums">{formatTimestamp(snapshot.scanned_at)}</span>
        </p>
      )}
    </div>
  );

  return (
    <div className="min-h-dvh bg-[#111215] text-[#ECEEF2]">
      <div className="flex min-h-dvh">
        <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-white/10 bg-[#181A1F] md:flex">
          <div className="flex items-center justify-center gap-2.5 px-4 pb-4 pt-5">
            <BrandMark />
            <p className="min-w-0 truncate text-sm font-semibold leading-5 text-[#ECEEF2]">
              inZOI Mod Manager
            </p>
          </div>
          <div className="flex-1 overflow-y-auto px-3">{navList(false)}</div>
          <div className="border-t border-white/10 p-3">{sidebarFooter(false)}</div>
        </aside>

        <aside className="sticky top-0 z-30 hidden h-dvh w-14 shrink-0 flex-col items-center border-r border-white/10 bg-[#181A1F] sm:flex md:hidden">
          <div className="flex h-14 shrink-0 items-center justify-center">
            <BrandMark />
          </div>
          <div className="flex-1 overflow-y-auto px-2">{navList(true)}</div>
          <div className="w-full p-2">{sidebarFooter(true)}</div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-20 border-b border-white/10 bg-[#111215]/90 backdrop-blur sm:hidden">
            <div className="flex items-center gap-3 px-4 py-3">
              <button
                type="button"
                onClick={() => setNavOpen((value) => !value)}
                aria-expanded={navOpen}
                aria-label={navOpen ? '收起导航' : '展开导航'}
                className="flex size-9 items-center justify-center rounded-lg border border-white/10 bg-[#181A1F] text-[#ECEEF2]"
              >
                {navOpen ? <X className="size-4" /> : <Menu className="size-4" />}
              </button>
              <BrandMark />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold leading-5">inZOI Mod Manager</p>
                <p className="truncate text-[10px] text-[#949BA8] tabular-nums">
                  {formatTimestamp(snapshot.scanned_at)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleRefreshScan()}
                disabled={busyAction !== null}
                aria-label="重新扫描"
                className="flex size-9 items-center justify-center rounded-lg bg-[#E86F51] text-white disabled:opacity-50"
              >
                <RefreshCw className={`size-4 ${refreshing ? 'animate-spin' : ''}`} />
              </button>
            </div>
            {navOpen ? (
              <div className="border-t border-white/10 bg-[#181A1F] p-3">
                {navList(false)}
                <div className="mt-3 border-t border-white/10 pt-3">{sidebarFooter(false)}</div>
              </div>
            ) : null}
          </header>

          <header className="hidden border-b border-white/10 px-6 py-4 sm:block">
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h1 className="truncate text-base font-semibold text-[#ECEEF2]">{activeItem.label}</h1>
                <p className="truncate text-[11px] text-[#949BA8]">{activeItem.hint}</p>
              </div>
              <div className="flex shrink-0 items-center gap-3 text-[11px] text-[#949BA8]">
                {downloadsRunning ? (
                  <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-[#E86F51]/40 bg-[#E86F51]/10 px-2.5 font-medium text-[#E86F51] tabular-nums">
                    <Loader2 className="size-3 animate-spin" />
                    正在下载 {downloadStatus?.batch?.completed ?? 0}/{downloadStatus?.batch?.total ?? 0}
                  </span>
                ) : null}
                {watcherRunning ? (
                  <button
                    type="button"
                    onClick={() => navigate('missing')}
                    title="前往缺失补齐查看监听日志"
                    className="inline-flex h-6 items-center gap-1.5 rounded-full border border-[#3FB984]/40 bg-[#3FB984]/10 px-2.5 font-medium text-[#3FB984] transition hover:bg-[#3FB984]/15"
                  >
                    <span className="relative flex size-1.5 shrink-0">
                      <span className="absolute inline-flex size-full animate-ping rounded-full bg-[#3FB984] opacity-75" />
                      <span className="relative inline-flex size-1.5 rounded-full bg-[#3FB984]" />
                    </span>
                    监听 Downloads
                  </button>
                ) : null}
                {busyAction !== null ? (
                  <span className="inline-flex items-center gap-1.5 text-[#E86F51]">
                    <Loader2 className="size-3.5 animate-spin" />
                    处理中
                  </span>
                ) : null}
                <span className="tabular-nums">扫描 {formatTimestamp(snapshot.scanned_at)}</span>
              </div>
            </div>
          </header>

          <main className="min-w-0 flex-1 px-4 py-4 sm:px-6">
            {tab === 'overview' ? (
              <OverviewPage
                snapshot={snapshot}
                busyAction={busyAction}
                onRestoreVault={handleRestoreVault}
                onRescueManaged={handleRescueManaged}
                onBackupModstate={handleBackupModstate}
                onSyncCurseForge={() => handleSyncCurseForge(false)}
                onOpenSettings={() => setSettingsOpen(true)}
                onNavigate={navigate}
              />
            ) : tab === 'saves' ? (
              <SaveInspectorPage
                snapshot={snapshot}
                onToggleMod={handleToggleMod}
                onNavigateMissing={() => navigate('missing')}
              />
            ) : tab === 'gallery' ? (
              <CanvasGalleryPage snapshot={snapshot} onOpenMissingForPreset={() => navigate('missing')} />
            ) : tab === 'missing' ? (
              <MissingCenterPage
                snapshot={snapshot}
                busyAction={busyAction}
                watcherStatus={watcherStatus}
                downloadStatus={downloadStatus}
                onSyncCurseForge={handleSyncCurseForge}
                onUploadForMod={handleUploadForMod}
                onStartDownloads={handleStartDownloads}
                onToggleWatcher={handleToggleWatcher}
                onScanWatcherNow={handleScanWatcherNow}
                onRegisterWatcherHint={handleRegisterWatcherHint}
              />
            ) : tab === 'vault' ? (
              <VaultPage
                snapshot={snapshot}
                busyAction={busyAction}
                onUploadFile={handleUploadFile}
                onRestoreVault={handleRestoreVault}
                onRescueManaged={handleRescueManaged}
                onDeployItem={handleDeployItem}
                onDeleteItem={handleDeleteItem}
                onUpdateModState={handleUpdateModState}
                onCleanupOrphans={handleCleanupOrphans}
              />
            ) : (
              <ProfilesPage
                snapshot={snapshot}
                profiles={profiles}
                backups={backups}
                busyAction={busyAction}
                onCreateProfile={handleCreateProfile}
                onCaptureProfile={handleCaptureProfile}
                onApplyProfile={handleApplyProfile}
                onDeleteProfile={handleDeleteProfile}
                onBackupModstate={handleBackupModstate}
                onRefreshProfiles={handleRefreshProfiles}
              />
            )}
          </main>
        </div>
      </div>

      <ToastStack toasts={toasts} onDismiss={dismissToast} />

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSaved={handleSettingsSaved}
      />
    </div>
  );
}
