import { AlertTriangle, Loader2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as api from './api';
import { ConfirmDialog } from './components/ConfirmDialog';
import { Sidebar } from './components/Sidebar';
import { ToastIcon } from './components/StatusBadge';
import { TopBar } from './components/TopBar';
import { getDesktopApi, openExternalUrl } from './desktop';
import { BackupRepairPage } from './pages/BackupRepairPage';
import { CanvasCommunityPage } from './pages/CanvasCommunityPage';
import { CanvasPresetsPage } from './pages/CanvasPresetsPage';
import { ConnectStorePage } from './pages/ConnectStorePage';
import { CurseForgeStorePage } from './pages/CurseForgeStorePage';
import { LocalModsPage } from './pages/LocalModsPage';
import { MissingCenterPage } from './pages/MissingCenterPage';
import { OverviewPage } from './pages/OverviewPage';
import { ProfilesPage } from './pages/ProfilesPage';
import { SavesPage } from './pages/SavesPage';
import { SettingsPage } from './pages/SettingsPage';
import type {
  BackupRecord,
  DownloadStatusResponse,
  ModProfileRecord,
  ModRecord,
  ModStateBatchItem,
  NavTab,
  PresetRecord,
  ProfileCreateMode,
  ProfileDiffResult,
  SaveRecord,
  ScanSnapshot,
  SettingsPublic,
  SettingsUpdate,
  UpdateCheckResult,
  VaultItemRecord,
  WatcherStatus,
} from './types';

interface ToastState {
  message: string;
  tone: 'info' | 'success' | 'error';
}

interface PendingGuard {
  title: string;
  description: string;
  run: () => Promise<void>;
}

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [pendingCanvasUrl, setPendingCanvasUrl] = useState<string | null>(null);
  const [initialSelectedPresetKey, setInitialSelectedPresetKey] = useState<string | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const [snapshot, setSnapshot] = useState<ScanSnapshot | null>(null);
  const [scanVersion, setScanVersion] = useState(0);
  const [settings, setSettings] = useState<SettingsPublic | null>(null);
  const snifferLoggingEnabled = Boolean(settings?.canvas_sniffer_logging);
  useEffect(() => {
    void window.desktopApi?.canvas?.setLoggingEnabled?.(snifferLoggingEnabled)?.catch(console.error);
  }, [snifferLoggingEnabled]);
  const [profiles, setProfiles] = useState<ModProfileRecord[]>([]);
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const [downloadStatus, setDownloadStatus] = useState<DownloadStatusResponse | null>(null);
  const [watcherStatus, setWatcherStatus] = useState<WatcherStatus | null>(null);
  const [gameRunning, setGameRunning] = useState(false);

  const [initialLoading, setInitialLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const prevDownloadRunningRef = useRef(false);
  const prevWatcherIngestedRef = useRef(0);

  const [launchModalOpen, setLaunchModalOpen] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [pendingGuard, setPendingGuard] = useState<PendingGuard | null>(null);

  // 全局浮层遮挡状态：任意全局确认弹窗开启时，原生 WebContentsView 必须让位给前端 UI
  const hasGlobalOverlay = launchModalOpen || pendingGuard !== null || updateModalOpen;

  const notify = useCallback((message: string, tone: ToastState['tone'] = 'info') => {
    setToast({ message, tone });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3200);
  }, []);

  const refreshAll = useCallback(async (forceScan = false) => {
    const [scanRes, settingsRes, profilesRes, backupsRes, dlRes, watchRes] = await Promise.all([
      forceScan ? api.refreshScan() : api.getScan(),
      api.getSettings(),
      api.listProfiles(),
      api.listBackups(),
      api.getDownloadStatus(),
      api.getWatcherStatus(),
    ]);
    setSnapshot(scanRes);
    setScanVersion((version) => version + 1);
    setGameRunning(Boolean(scanRes.game_running || scanRes.health.game_running));
    setSettings(settingsRes);
    setProfiles(profilesRes);
    setBackups(backupsRes);
    setDownloadStatus(dlRes);
    setWatcherStatus(watchRes);
    prevDownloadRunningRef.current = dlRes.running;
    prevWatcherIngestedRef.current = watchRes.ingested_count;
  }, []);

  const refreshPresetSnapshot = useCallback(() => {
    void api.getScan().then((scan) => setSnapshot(scan)).catch(() => {});
  }, []);

  useEffect(() => {
    let active = true;
    setInitialLoading(true);
    refreshAll(false)
      .then(() => {
        if (!active) return;
        setLoadError(null);
        void api.checkAppUpdate().then((result) => {
          if (active && !result.error) setUpdateInfo(result);
        }).catch(() => {});
      })
      .catch((err) => {
        if (active) {
          setLoadError(err instanceof Error ? err.message : '无法连接本地 ZOIKit 服务');
        }
      })
      .finally(() => {
        if (active) setInitialLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshAll]);

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const result = await api.checkAppUpdate(true);
      setUpdateInfo(result);
      if (result.error) notify(result.error, 'error');
      else if (result.has_update) notify(`发现新版本 v${result.latest_version}`, 'success');
      else notify('当前已是最新版本', 'success');
    } catch {
      notify('暂时无法检查更新，请稍后重试。', 'error');
    } finally {
      setCheckingUpdate(false);
    }
  };

  useEffect(() => getDesktopApi()?.downloads?.onEvent((ev) => {
    if (ev.type === 'started') {
      notify(`正在下载并备份至安全库：${ev.filename}`, 'info');
    } else if (ev.type === 'completed') {
      notify(`已自动备份至安全库并部署：${ev.displayName || ev.projectName || ev.filename}`, 'success');
      void refreshAll(true).catch(() => {});
    } else if (ev.type === 'failed') {
      notify(`下载入库失败（${ev.filename}）：${ev.error || '未知错误'}`, 'error');
    }
  }), [notify, refreshAll]);

  // 定时轮询游戏运行状态
  useEffect(() => {
    const timer = window.setInterval(() => {
      api
        .getHealth()
        .then((h) => setGameRunning(Boolean(h.game_running)))
        .catch(() => {});
    }, 10000);
    return () => window.clearInterval(timer);
  }, []);

  // 下载运行中高频轮询
  useEffect(() => {
    if (!downloadStatus?.running) return;
    const timer = window.setInterval(() => {
      api
        .getDownloadStatus()
        .then((res) => {
          setDownloadStatus(res);
          if (prevDownloadRunningRef.current && !res.running) {
            prevDownloadRunningRef.current = false;
            void refreshAll(true);
            if (res.batch) {
              notify(
                `下载队列已完成：成功 ${res.batch.completed}，跳过 ${res.batch.skipped}，失败 ${res.batch.failed}`,
                res.batch.failed > 0 ? 'info' : 'success',
              );
            }
          }
        })
        .catch(() => {});
    }, 1200);
    return () => window.clearInterval(timer);
  }, [downloadStatus?.running, refreshAll, notify]);

  // Downloads 目录监听中轮询新入库事件
  useEffect(() => {
    if (!watcherStatus?.running) return;
    const timer = window.setInterval(() => {
      api
        .getWatcherStatus()
        .then((res) => {
          setWatcherStatus(res);
          if (res.ingested_count > prevWatcherIngestedRef.current) {
            const delta = res.ingested_count - prevWatcherIngestedRef.current;
            prevWatcherIngestedRef.current = res.ingested_count;
            void refreshAll(true);
            notify(`Downloads 监听自动备份入库 ${delta} 个新模组`, 'success');
          }
        })
        .catch(() => {});
    }, 3000);
    return () => window.clearInterval(timer);
  }, [watcherStatus?.running, refreshAll, notify]);

  // 切离 Canvas 社区页或打开任意全局确认弹窗时，立即隐藏原生 WebContentsView（保活不销毁）
  useEffect(() => {
    if (activeTab !== 'canvas-community' || hasGlobalOverlay) {
      const canvasApi = getDesktopApi()?.canvas;
      if (canvasApi) {
        void canvasApi.hide().catch(() => {});
      }
    }
  }, [activeTab, hasGlobalOverlay]);

  // 高风险写盘保护包装器
  const runGuardedWrite = useCallback(
    async (
      actionKey: string,
      guardTitle: string,
      guardDescription: string,
      fn: () => Promise<void>,
    ) => {
      const execute = async () => {
        setBusyAction(actionKey);
        try {
          await fn();
        } catch (err) {
          notify(err instanceof Error ? err.message : '操作失败', 'error');
        } finally {
          setBusyAction(null);
        }
      };

      if (gameRunning && (settings?.lock_writes_when_running ?? true)) {
        setPendingGuard({
          title: `游戏运行中：${guardTitle}`,
          description: `检测到 inZOI-Win64-Shipping.exe 正在运行。${guardDescription}，是否仍要继续？`,
          run: execute,
        });
        return;
      }
      await execute();
    },
    [gameRunning, settings?.lock_writes_when_running, notify],
  );

  const handleRescan = async () => {
    setScanning(true);
    try {
      await refreshAll(true);
      notify('已完成本地模组与安全库全量扫描', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : '重新扫描失败', 'error');
    } finally {
      setScanning(false);
    }
  };

  const executeLaunch = async (autoRestore: boolean) => {
    setLaunchModalOpen(false);
    setBusyAction('launch');
    try {
      const res = await api.launchGame(autoRestore);
      if (autoRestore) {
        await refreshAll(true);
      }
      const extra = res.restored_count > 0 ? `（已修复 ${res.restored_count} 项部署）` : '';
      notify(`${res.message || '正在启动 inZOI'}${extra}`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : '启动游戏失败', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleLaunchClick = () => {
    const driftCount = snapshot?.health.vault_drift_count ?? 0;
    if ((settings?.prelaunch_check_enabled ?? true) && driftCount > 0) {
      setLaunchModalOpen(true);
      return;
    }
    void executeLaunch(false);
  };

  const handleFixAllIssues = async () => {
    await runGuardedWrite(
      'fix-all',
      '一键修复与迁移备份',
      '将向游戏模组目录写入修复部署文件并备份游戏官方模组目录内容',
      async () => {
        const msgs: string[] = [];
        if ((snapshot?.health.managed_at_risk_count ?? 0) > 0) {
          const rescue = await api.rescueManagedMods();
          if (rescue.rescued_count > 0) {
            msgs.push(`迁移备份 ${rescue.rescued_count} 项`);
          }
        }
        if ((snapshot?.health.vault_drift_count ?? 0) > 0) {
          const restore = await api.restoreVault();
          if (restore.restored_count > 0) {
            msgs.push(`修复部署 ${restore.restored_count} 项`);
          }
        }
        await refreshAll(true);
        notify(msgs.length > 0 ? `已完成：${msgs.join('，')}` : '当前无需修复项', 'success');
      },
    );
  };

  const handleRestoreVault = async () => {
    await runGuardedWrite(
      'restore',
      '一键修复安全库',
      '将把安全库内缺失的防清空部署补回游戏目录',
      async () => {
        const res = await api.restoreVault();
        await refreshAll(true);
        notify(
          `安全库修复完成：补回 ${res.restored_count} 项，已有 ${res.already_ok_count} 项正常`,
          'success',
        );
      },
    );
  };

  const handleRescueOfficialDir = async () => {
    await runGuardedWrite(
      'rescue',
      '迁移备份游戏官方模组目录',
      '将把游戏官方模组目录内的模组备份到安全库并建立防清空部署',
      async () => {
        const res = await api.rescueManagedMods();
        await refreshAll(true);
        notify(
          `迁移备份完成：新增备份 ${res.rescued_count} 项（跳过 ${res.skipped_count} 项）`,
          'success',
        );
      },
    );
  };

  const handleDeployVaultItem = async (itemId: string) => {
    await runGuardedWrite(
      'deploy',
      '重新防清空部署',
      '将把该安全库条目重新部署到游戏模组目录',
      async () => {
        const item = await api.deployVaultItem(itemId);
        await refreshAll(true);
        notify(`已重新部署 ${item.display_name || item.project_name}`, 'success');
      },
    );
  };

  const handleDeleteVaultItem = async (itemId: string, undeploy: boolean) => {
    await runGuardedWrite(
      'delete-vault',
      '移出安全库',
      '将删除该安全库条目（及对应部署）',
      async () => {
        await api.deleteVaultItem(itemId, undeploy);
        await refreshAll(true);
        notify('已从安全库移出该模组', 'success');
      },
    );
  };

  const handleBatchUpdateStates = async (items: ModStateBatchItem[], message?: string) => {
    await runGuardedWrite(
      'batch-state',
      '修改模组启停与加载顺序',
      '将写入 modstate.json 并同步 .pak 物理部署状态',
      async () => {
        const res = await api.updateModStatesBatch(items);
        await refreshAll(true);
        notify(message || `已更新 ${res.updated_count} 项模组状态`, 'success');
      },
    );
  };

  const handleIngestLocalProjects = async (projectNames: string[]) => {
    await runGuardedWrite(
      'ingest-local',
      '备份本地独立模组至安全库',
      '将复制本地未备份模组原件到安全库',
      async () => {
        const res = await api.ingestLocalMods(projectNames);
        await refreshAll(true);
        notify(`已备份 ${res.ingested_count} 项本地模组至安全库`, 'success');
      },
    );
  };

  const handleUploadFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    await runGuardedWrite(
      'upload',
      '上传模组入安全库',
      '将解压并部署上传的模组文件到游戏目录',
      async () => {
        let ok = 0;
        for (const f of list) {
          await api.uploadVaultFile(f);
          ok++;
        }
        await refreshAll(true);
        notify(`已成功备份并部署 ${ok} 个模组文件`, 'success');
      },
    );
  };

  const handleUploadBindMod = async (file: File, mod: ModRecord) => {
    await runGuardedWrite(
      'upload-bind',
      `手动绑定上传 ${mod.name}`,
      '将解压并部署模组到游戏目录',
      async () => {
        await api.uploadVaultFile(file, mod.ugc_id, mod.name);
        await refreshAll(true);
        notify(`已将 ${mod.name} 备份入安全库并完成部署`, 'success');
      },
    );
  };

  const handleSyncCurseForge = async () => {
    setBusyAction('sync-cf');
    try {
      const res = await api.syncCurseForge(undefined, false);
      await refreshAll(true);
      if (res.error) {
        notify(`同步完成但有告警：${res.error}`, 'info');
      } else {
        notify(
          `元数据同步完成：API 获取 ${res.fetched_from_api} 项，本地降级 ${res.used_fallback} 项`,
          'success',
        );
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : '同步 CurseForge 元数据失败', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleBackupModstate = async () => {
    setBusyAction('backup');
    try {
      const record = await api.createModstateBackup();
      const updated = await api.listBackups();
      setBackups(updated);
      notify(`已创建模组配置快照 ${record.filename}`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : '创建快照失败', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRestoreBackup = async (filename: string) => {
    await runGuardedWrite(
      'restore-backup',
      '回滚模组配置快照',
      '将恢复历史模组启用与排序配置，并同步 .pak 模组的启停状态',
      async () => {
        const res = await api.restoreModstateBackup(filename);
        await refreshAll(true);
        notify(`已回滚至快照 ${res.filename}（共 ${res.restored_mods} 项记录）`, 'success');
      },
    );
  };

  const openCanvasUrl = (url: string) => {
    setPendingCanvasUrl(url);
    setActiveTab('canvas-community');
  };

  const handleDeletePreset = async (preset: PresetRecord) => {
    await runGuardedWrite(
      'delete-preset',
      '删除预设',
      `将删除本地预设「${preset.title}」的目录`,
      async () => {
        const res = await api.deleteLocalPreset(preset.preset_key);
        await refreshAll(true);
        if (!res.deleted) {
          notify(`未能删除本地预设：${preset.title}`, 'error');
          return;
        }
        notify(`已删除本地预设：${preset.title}`, 'success');
      },
    );
  };

  const handleDeletePresetsBatch = async (keys: string[], onDeleted: () => void) => {
    await runGuardedWrite(
      'delete-presets-batch',
      '批量删除预设',
      `将删除选中的 ${keys.length} 个本地预设文件夹`,
      async () => {
        const result = await api.deleteLocalPresetsBatch(keys);
        const failed = Object.keys(result.failed).length;
        const summary = `已删除 ${result.deleted_count} 个本地预设${failed ? `，${failed} 个删除失败` : ''}`;
        try {
          await refreshAll(true);
          notify(summary, failed ? 'error' : 'success');
        } catch {
          notify(`${summary}。列表刷新失败，请重新扫描。`, 'error');
        } finally {
          onDeleted();
        }
      },
    );
  };

  const reportPresetMaintenance = async (summary: string, failed: Record<string, string>) => {
    const reasons = Object.values(failed);
    const feedback = reasons.length ? `${summary}，失败 ${reasons.length} 项（${reasons[0]}）` : summary;
    try {
      await refreshAll(true);
      notify(feedback, reasons.length ? 'error' : 'success');
    } catch {
      notify(`${feedback}。列表刷新失败，请重新扫描。`, 'error');
    }
  };

  const handlePromotePresets = (keys: string[]) => runGuardedWrite(
    'promote-presets',
    '移入正式目录生效',
    `将尝试移入 ${keys.length} 个暂缓预设`,
    async () => {
      const result = await api.promotePresets(keys);
      await reportPresetMaintenance(`已移入 ${result.promoted_count} 个预设`, result.failed);
    },
  );

  const handleCleanupDuplicates = (key?: string) => runGuardedWrite(
    'cleanup-deferred-duplicates',
    '清理重复副本',
    '将对比重复预设的贴图与资产数量，保留更丰富的版本并清理冗余副本',
    async () => {
      const result = await api.cleanupDeferredDuplicates(key);
      const replacedNote = (result.replaced_count ?? 0) > 0
        ? `（其中 ${result.replaced_count} 个已自动保留资产更丰富的版本）`
        : '';
      await reportPresetMaintenance(`已清理 ${result.deleted_count} 个重复副本${replacedNote}`, result.failed);
    },
  );

  const handleCleanupTemp = async () => {
    await runGuardedWrite(
      'cleanup-temp',
      '清理临时内容',
      '将移除游戏模组目录中的临时内容',
      async () => {
        const res = await api.cleanupTempRemnants();
        await refreshAll(true);
        if (res.failed?.length) {
          notify(`已清理 ${res.removed_count} 项，仍有 ${res.failed.length} 项无法删除（可能被占用）：${res.failed.join('、')}`, 'error');
        } else if (res.removed_count === 0) {
          notify('未发现可清理的临时内容', 'info');
        } else {
          notify(`已清理 ${res.removed_count} 项临时内容`, 'success');
        }
      },
    );
  };

  const handleCleanupOrphans = async (itemIds: string[], deleteBackup: boolean) => {
    await runGuardedWrite(
      'cleanup-orphans',
      '清理零引用模组',
      deleteBackup ? '将移除选中模组的部署文件及安全库备份' : '将卸载并停用选中的零引用模组',
      async () => {
        const res = await api.cleanupOrphans({
          item_ids: itemIds,
          undeploy: true,
          dry_run: false,
          delete_backup: deleteBackup,
        });
        await refreshAll(true);
        notify(
          deleteBackup
            ? `已清理 ${res.removed_count} 个零引用模组（含安全库备份）`
            : `已卸载并停用 ${res.removed_count} 个零引用模组（保留安全库备份）`,
          'success',
        );
      },
    );
  };

  const handleEnableCanvasDependencies = async (projectNames: string[], hasVaultOnly: boolean) => {
    await runGuardedWrite('canvas-dependencies', '启用 Canvas 前置模组', '将部署或启用前置模组', async () => {
      let restored = 0;
      let enabled = 0;
      try {
        if (hasVaultOnly) restored = (await api.restoreVault()).restored_count;
        if (projectNames.length) {
          const items = projectNames.map((project_name) => ({ project_name, enabled: true }));
          const updated = await api.updateModStatesBatch(items);
          enabled = updated.updated_count;
          const vaultOnlyProjects = new Set(snapshot?.mods
            .filter((mod) => mod.presence === 'vault_only')
            .map((mod) => mod.project_name));
          // 修复只部署已启用的条目，刚启用的目录型模组需要再部署。
          if (hasVaultOnly && updated.items.some((item) =>
            item.kind === 'mod_dir' && vaultOnlyProjects.has(item.project_name),
          )) {
            restored += (await api.restoreVault()).restored_count;
          }
        }
      } finally {
        await refreshAll(true);
      }
      notify(
        restored || enabled ? `已修复 ${restored} 项部署，已启用 ${enabled} 项模组` : '当前未能部署前置模组',
        restored || enabled ? 'success' : 'info',
      );
    });
  };

  const handleToggleWatcher = async (enabled: boolean) => {
    setBusyAction('watcher');
    try {
      const res = await api.toggleWatcher(enabled);
      setWatcherStatus(res);
      setSettings((prev) => (prev ? { ...prev, watcher_enabled: res.running } : prev));
      notify(res.running ? '已开启 Downloads 目录自动监听' : '已暂停 Downloads 目录监听', 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : '切换目录监听失败', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleScanWatcherNow = async () => {
    setBusyAction('watcher-scan');
    try {
      const res = await api.scanWatcherNow();
      setWatcherStatus(res);
      await refreshAll(true);
      notify('已完成 Downloads 目录手动扫描', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : '扫描目录失败', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateProfile = async (
    name: string,
    description: string,
    mode: ProfileCreateMode,
  ) => {
    setBusyAction('create-profile');
    try {
      const created = await api.createProfile({ name, description, mode });
      setProfiles(await api.listProfiles());
      notify(`已创建配置集「${created.name}」`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : '创建配置集失败', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCaptureProfile = async (profile: ModProfileRecord) => {
    setBusyAction('capture-profile');
    try {
      await api.captureProfile(profile.profile_id);
      setProfiles(await api.listProfiles());
      notify(`已用当前启停状态覆盖「${profile.name}」`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : '覆盖捕获失败', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleApplyProfile = async (profile: ModProfileRecord) => {
    await runGuardedWrite(
      'apply-profile',
      `切换配置集「${profile.name}」`,
      '将覆盖 modstate.json 并同步 .pak 物理部署状态',
      async () => {
        const res = await api.applyProfile(profile.profile_id);
        await refreshAll(true);
        notify(`已切换至「${res.name}」（启用 ${res.enabled_mods} 项模组）`, 'success');
      },
    );
  };

  const handleDeleteProfile = async (profile: ModProfileRecord) => {
    setBusyAction('delete-profile');
    try {
      await api.deleteProfile(profile.profile_id);
      setProfiles(await api.listProfiles());
      notify(`已删除配置集「${profile.name}」`, 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : '删除配置集失败', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePreviewProfileDiff = async (
    profile: ModProfileRecord,
  ): Promise<ProfileDiffResult | null> => {
    try {
      return await api.getProfileDiff(profile.profile_id);
    } catch (err) {
      notify(err instanceof Error ? err.message : '获取差异失败', 'error');
      return null;
    }
  };

  const handleSaveAsProfileFromSave = async (save: SaveRecord) => {
    const baseName = save.is_main ? `主存档 ${save.save_id}` : `存档 ${save.save_id}`;
    await handleCreateProfile(baseName, `按存档 ${save.save_id} 生成的模组方案`, 'main_save');
  };

  const handleEnableOnlyPresetMods = async (preset: PresetRecord) => {
    if (!snapshot) return;
    const targetUgcs = new Set(preset.mod_ids);
    const patches: ModStateBatchItem[] = snapshot.mods
      .filter((m) => m.presence !== 'missing' && Boolean(m.project_name))
      .map((m) => ({
        project_name: m.project_name as string,
        enabled: m.ugc_id !== null && targetUgcs.has(m.ugc_id),
      }));
    if (patches.length === 0) return;
    await handleBatchUpdateStates(
      patches,
      `已仅启用预设「${preset.title}」所需的已装模组`,
    );
  };

  /**
   * 保存设置并触发全量刷新；成功返回 true。
   * 显式返回布尔值，便于调用方（如存档页「设为主存档」）区分成功与失败。
   */
  const handleSaveSettings = async (patch: SettingsUpdate): Promise<boolean> => {
    setBusyAction('save-settings');
    try {
      const updated = await api.updateSettings(patch);
      setSettings(updated);
      await refreshAll(true);
      notify('设置已保存并生效', 'success');
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存设置失败', 'error');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenPath = async (path: string) => {
    try {
      await api.openLocalPath(path);
    } catch (err) {
      notify(err instanceof Error ? err.message : '打开目录失败', 'error');
    }
  };

  const sidebarCounts = useMemo(() => {
    const localMods = snapshot
      ? snapshot.mods.filter((m) => m.presence !== 'missing').length
      : 0;
    return {
      localMods,
      presets: snapshot?.health.total_presets ?? 0,
      saves: snapshot?.saves.length ?? 0,
      missing: snapshot?.health.missing_cf_mods ?? 0,
      profiles: profiles.length,
      repairCount:
        (snapshot?.health.vault_drift_count ?? 0) +
        (snapshot?.health.managed_at_risk_count ?? 0),
    };
  }, [snapshot, profiles.length]);

  const isSplitPaneTab =
    activeTab === 'curseforge' ||
    activeTab === 'canvas-presets' ||
    (activeTab === 'canvas-community' && Boolean(getDesktopApi()?.canvas));

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#FAFAFA] text-zinc-900">
      <Sidebar
        activeTab={activeTab}
        collapsed={sidebarCollapsed}
        counts={sidebarCounts}
        gameRunning={gameRunning}
        watcherRunning={Boolean(watcherStatus?.running)}
        watcherBusy={busyAction === 'watcher'}
        onSelectTab={setActiveTab}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        onToggleWatcher={() => void handleToggleWatcher(!(watcherStatus?.running ?? false))}
      />

      <div
        className={`flex-1 flex flex-col h-screen overflow-hidden bg-[#FAFAFA] transition-all duration-200 ${
          sidebarCollapsed ? 'ml-[68px]' : 'ml-[240px]'
        }`}
      >
        <TopBar
          activeTab={activeTab}
          scanning={scanning}
          launching={busyAction === 'launch'}
          gameRunning={gameRunning}
          downloadStatus={downloadStatus}
          onRescan={() => void handleRescan()}
          onLaunchGame={handleLaunchClick}
          onOpenMissing={() => setActiveTab('missing')}
          updateVersion={updateInfo?.has_update ? updateInfo.latest_version : null}
          onOpenUpdate={() => setUpdateModalOpen(true)}
        />

        <main
          className={`flex-1 bg-white rounded-tl-2xl border-t border-l border-zinc-200/80 ${
            isSplitPaneTab ? 'overflow-hidden' : 'overflow-y-auto'
          }`}
        >
          {initialLoading ? (
            <div className="h-full flex flex-col items-center justify-center gap-2.5 text-zinc-400">
              <Loader2 className="w-5 h-5 animate-spin" />
              <span className="text-[13px]">正在扫描本地模组、存档与安全库...</span>
            </div>
          ) : loadError || !snapshot ? (
            <div className="h-full flex flex-col items-center justify-center gap-3 px-6 text-center">
              <AlertTriangle className="w-6 h-6 text-amber-600" />
              <div className="text-[14px] font-semibold text-zinc-900">无法加载本地服务数据</div>
              <p className="text-[12px] text-zinc-500 max-w-md">{loadError || '未知错误'}</p>
              <button
                type="button"
                onClick={() => void handleRescan()}
                className="h-8 px-4 rounded-full bg-zinc-900 text-white text-[12px] font-medium hover:bg-zinc-800"
              >
                重新连接
              </button>
            </div>
          ) : (
            <>
              {activeTab === 'overview' && (
                <OverviewPage
                  snapshot={snapshot}
                  orphanModAlerts={settings?.orphan_mod_alerts}
                  profiles={profiles}
                  busyAction={busyAction}
                  onNavigate={setActiveTab}
                  onFixAllIssues={handleFixAllIssues}
                  onDeployVaultItem={(item: VaultItemRecord) =>
                    handleDeployVaultItem(item.item_id)
                  }
                  onApplyProfile={handleApplyProfile}
                  onSyncCurseForge={handleSyncCurseForge}
                  onBackupModstate={handleBackupModstate}
                />
              )}

              {activeTab === 'canvas-community' && (
                <CanvasCommunityPage
                  pendingUrl={pendingCanvasUrl}
                  onConsumePendingUrl={() => setPendingCanvasUrl(null)}
                  presetsCount={snapshot.health.total_presets}
                  localPresets={snapshot.presets}
                  onPresetMetaUpdated={refreshPresetSnapshot}
                  onOpenLocalPreset={(presetKey) => {
                    setInitialSelectedPresetKey(presetKey);
                    setActiveTab('canvas-presets');
                  }}
                  overlayBlocked={hasGlobalOverlay}
                  onNavigate={setActiveTab}
                  scanVersion={scanVersion}
                  actionBusy={Boolean(busyAction)}
                  snifferLoggingEnabled={snifferLoggingEnabled}
                  onEnableAndDeploy={handleEnableCanvasDependencies}
                />
              )}

              {activeTab === 'curseforge' && (
                <CurseForgeStorePage
                  snapshot={snapshot}
                  apiKeyConfigured={Boolean(settings?.cf_api_key_configured)}
                  onNavigate={setActiveTab}
                />
              )}

              {activeTab === 'connect' && <ConnectStorePage onNavigate={setActiveTab} />}

              {activeTab === 'local-mods' && (
                <LocalModsPage
                  snapshot={snapshot}
                  gameRunning={gameRunning}
                  lockWritesWhenRunning={settings?.lock_writes_when_running ?? true}
                  busyAction={busyAction}
                  onUploadFiles={handleUploadFiles}
                  onBatchUpdateStates={handleBatchUpdateStates}
                  onIngestLocalProjects={handleIngestLocalProjects}
                  onRescueOfficialDir={handleRescueOfficialDir}
                  onDeployVaultItem={handleDeployVaultItem}
                  onDeleteVaultItem={handleDeleteVaultItem}
                  onOpenPath={handleOpenPath}
                />
              )}

              {activeTab === 'canvas-presets' && (
                <CanvasPresetsPage
                  onOpenCanvasUrl={openCanvasUrl}
                  onDeletePresetsBatch={handleDeletePresetsBatch}
                  initialSelectedPresetKey={initialSelectedPresetKey}
                  onConsumeInitialPresetKey={() => setInitialSelectedPresetKey(null)}
                  onDeletePreset={handleDeletePreset}
                  onPromotePresets={handlePromotePresets}
                  onCleanupDuplicates={handleCleanupDuplicates}
                  snapshot={snapshot}
                  busyAction={busyAction}
                  onEnableOnlyPresetMods={handleEnableOnlyPresetMods}
                />
              )}

              {activeTab === 'saves' && (
                <SavesPage
                  snapshot={snapshot}
                  busyAction={busyAction}
                  onBatchUpdateStates={handleBatchUpdateStates}
                  onSaveAsProfile={handleSaveAsProfileFromSave}
                  onSetMainSave={async (saveId: string) => {
                    const ok = await handleSaveSettings({ main_save_id: saveId });
                    if (!ok) {
                      throw new Error(`未能将「${saveId}」设为主存档`);
                    }
                  }}
                  onRescueOfficialDir={handleRescueOfficialDir}
                  onRestoreVault={handleRestoreVault}
                  onNavigate={setActiveTab}
                />
              )}

              {activeTab === 'missing' && (
                <MissingCenterPage
                  snapshot={snapshot}
                  watcherStatus={watcherStatus}
                  busyAction={busyAction}
                  onSyncMetadata={handleSyncCurseForge}
                  onOpenCanvasUrl={openCanvasUrl}
                  onDeletePreset={handleDeletePreset}
                  onToggleWatcher={handleToggleWatcher}
                  onScanWatcherNow={handleScanWatcherNow}
                  onUploadBindMod={handleUploadBindMod}
                  onOpenPath={handleOpenPath}
                />
              )}

              {activeTab === 'profiles' && (
                <ProfilesPage
                  snapshot={snapshot}
                  profiles={profiles}
                  busyAction={busyAction}
                  onCreateProfile={handleCreateProfile}
                  onCaptureProfile={handleCaptureProfile}
                  onApplyProfile={handleApplyProfile}
                  onDeleteProfile={handleDeleteProfile}
                  onPreviewDiff={handlePreviewProfileDiff}
                />
              )}

              {activeTab === 'backup-repair' && (
                <BackupRepairPage
                  snapshot={snapshot}
                  settings={settings}
                  backups={backups}
                  busyAction={busyAction}
                  onRestoreVault={handleRestoreVault}
                  onRescan={handleRescan}
                  onRescueOfficialDir={handleRescueOfficialDir}
                  onCleanupTemp={handleCleanupTemp}
                  onCreateBackup={handleBackupModstate}
                  onRestoreBackup={handleRestoreBackup}
                  onCleanupOrphans={handleCleanupOrphans}
                />
              )}

              {activeTab === 'settings' && (
                <SettingsPage
                  settings={settings}
                  updateInfo={updateInfo}
                  checkingUpdate={checkingUpdate}
                  onCheckUpdate={() => void handleCheckUpdate()}
                  paths={snapshot.paths}
                  saves={snapshot.saves}
                  busyAction={busyAction}
                  onSaveSettings={async (patch) => {
                    await handleSaveSettings(patch);
                  }}
                  onNotify={notify}
                />
              )}
            </>
          )}
        </main>
      </div>

      {updateInfo && (
        <ConfirmDialog
          open={updateModalOpen}
          title={updateInfo.release_name || '发现新版本'}
          confirmLabel="前往 GitHub 下载"
          cancelLabel="稍后提醒"
          onCancel={() => setUpdateModalOpen(false)}
          onConfirm={() => {
            void openExternalUrl(updateInfo.release_url)
              .then(() => setUpdateModalOpen(false))
              .catch(() => notify('无法打开 GitHub 下载页面', 'error'));
          }}
        >
          <p className="font-medium tabular-nums text-zinc-900">
            v{updateInfo.current_version} → v{updateInfo.latest_version}
          </p>
          <p className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words">
            {updateInfo.release_notes.trim() || '此版本未提供更新说明。'}
          </p>
        </ConfirmDialog>
      )}

      {/* 启动前预检确认框 */}
      <ConfirmDialog
        open={launchModalOpen}
        title="启动前预检：检测到安全库待修复项"
        description={`安全库中有 ${
          snapshot?.health.vault_drift_count ?? 0
        } 个已启用模组的防清空部署缺失。建议先一键修复再启动 inZOI，避免进游戏后存档缺少模组。`}
        confirmLabel="修复并启动"
        secondaryLabel="直接启动"
        confirmTone="amber"
        busy={busyAction === 'launch'}
        onCancel={() => setLaunchModalOpen(false)}
        onSecondary={() => void executeLaunch(false)}
        onConfirm={() => void executeLaunch(true)}
      />

      {/* 游戏运行中写盘二次确认框 */}
      <ConfirmDialog
        open={pendingGuard !== null}
        title={pendingGuard?.title ?? '安全确认'}
        description={pendingGuard?.description}
        confirmLabel="仍然继续"
        confirmTone="amber"
        busy={busyAction !== null}
        onCancel={() => setPendingGuard(null)}
        onConfirm={() => {
          const task = pendingGuard;
          setPendingGuard(null);
          if (task) void task.run();
        }}
      />

      {toast && (
        <div className={`pointer-events-none fixed right-5 z-50 flex items-center gap-2 px-4 py-2.5 rounded-full bg-zinc-900 text-white shadow-lg text-[13px] max-w-md ${activeTab === 'canvas-community' && getDesktopApi()?.canvas ? 'top-3' : 'bottom-5'}`}>
          <ToastIcon tone={toast.tone} />
          <span className="min-w-0 break-all">{toast.message}</span>
        </div>
      )}
    </div>
  );
}

export default App;
