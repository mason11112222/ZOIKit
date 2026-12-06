import { useMemo, useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import type { BackupRecord, ScanSnapshot, SettingsPublic } from '../types';

interface BackupRepairPageProps {
  snapshot: ScanSnapshot;
  settings: SettingsPublic | null;
  backups: BackupRecord[];
  busyAction: string | null;
  onRestoreVault: () => Promise<void>;
  onRescan: () => Promise<void>;
  onRescueOfficialDir: () => Promise<void>;
  onCleanupTemp: () => Promise<void>;
  onCreateBackup: () => Promise<void>;
  onRestoreBackup: (filename: string) => Promise<void>;
  onCleanupOrphans: (itemIds: string[], deleteBackup: boolean) => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDateTime(iso: string): string {
  if (!iso) return '未知时间';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 19).replace('T', ' ');
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate(),
  ).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(
    d.getMinutes(),
  ).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

export function BackupRepairPage({
  snapshot,
  settings,
  backups,
  busyAction,
  onRestoreVault,
  onRescan,
  onRescueOfficialDir,
  onCleanupTemp,
  onCreateBackup,
  onRestoreBackup,
  onCleanupOrphans,
}: BackupRepairPageProps) {
  const { health, vault_items, mods } = snapshot;

  const driftedItems = useMemo(
    () => vault_items.filter((i) => i.enabled && !i.deployed),
    [vault_items],
  );

  const officialAtRiskMods = useMemo(
    () => mods.filter((m) => m.presence === 'managed_at_risk'),
    [mods],
  );

  const orphanItems = useMemo(
    () => vault_items.filter((i) => i.save_refs.length === 0 && i.preset_refs.length === 0),
    [vault_items],
  );

  const [selectedOrphans, setSelectedOrphans] = useState<Set<string>>(
    () => new Set(orphanItems.map((i) => i.item_id)),
  );
  const [confirmRollback, setConfirmRollback] = useState<BackupRecord | null>(null);
  const [confirmCleanOrphans, setConfirmCleanOrphans] = useState(false);
  const [deleteBackup, setDeleteBackup] = useState(true);
  const [showGhosts, setShowGhosts] = useState(false);

  const effectiveSelectedIds = useMemo(() => {
    const validIds = new Set(orphanItems.map((i) => i.item_id));
    return Array.from(selectedOrphans).filter((id) => validIds.has(id));
  }, [orphanItems, selectedOrphans]);

  const orphanTotalBytes = useMemo(
    () => orphanItems.reduce((sum, item) => sum + (item.size_bytes || 0), 0),
    [orphanItems],
  );

  const toggleOrphan = (itemId: string) => {
    const next = new Set(selectedOrphans);
    if (next.has(itemId)) next.delete(itemId);
    else next.add(itemId);
    setSelectedOrphans(next);
  };

  const deployModeLabel =
    settings?.deploy_mode === 'junction' ? 'Junction 目录映射' : '安全文件复制';

  return (
    <div className="px-8 py-6">
      <div className="max-w-[1160px] mx-auto">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* 卡片 1：安全库部署修复 */}
          <section className="bg-white rounded-xl border border-zinc-200/90 flex flex-col justify-between">
            <div className="flex flex-col gap-3 p-5 pb-4">
              <div className="flex flex-col gap-1">
                <h2 className="text-[16px] font-semibold text-zinc-900">安全库部署修复</h2>
                <p className="text-[12px] text-zinc-500 tabular-nums">
                  {health.vault_deployed} 已保护部署 · {health.vault_drift_count} 项待修复 · 部署方式：
                  {deployModeLabel}
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={busyAction !== null || health.vault_drift_count === 0}
                  onClick={() => void onRestoreVault()}
                  className={`h-8 px-4 rounded-full text-[12px] font-medium transition-colors tabular-nums disabled:opacity-50 ${
                    health.vault_drift_count > 0
                      ? 'bg-amber-600 hover:bg-amber-700 text-white'
                      : 'bg-zinc-900 hover:bg-zinc-800 text-white'
                  }`}
                >
                  {busyAction === 'restore'
                    ? '修复中...'
                    : `一键修复安全库 (${health.vault_drift_count})`}
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void onRescan()}
                  className="h-8 px-4 rounded-full bg-white border border-zinc-200/90 text-zinc-800 hover:bg-zinc-100 text-[12px] font-medium transition-colors disabled:opacity-50"
                >
                  全量完整性校验
                </button>
              </div>
            </div>

            <div className="border-t border-zinc-100 divide-y divide-zinc-100">
              {driftedItems.length === 0 ? (
                <div className="px-5 py-6 text-[12px] text-zinc-400 flex items-center justify-between">
                  <span>安全库内全部已启用模组均已完整部署，无缺失漂移。</span>
                  <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[11px] font-medium">
                    状态正常
                  </span>
                </div>
              ) : (
                driftedItems.slice(0, 6).map((item) => (
                  <div
                    key={item.item_id}
                    className="px-5 py-2.5 flex items-center justify-between gap-3 hover:bg-[#FAFAFA] transition-colors"
                  >
                    <span className="text-[13px] text-zinc-900 truncate font-mono">
                      {item.project_name}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200/80 text-amber-700 text-[11px] font-medium shrink-0">
                      {item.kind === 'pak' ? '~mods 部署缺失' : '防清空部署缺失'}
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* 卡片 2：游戏官方模组目录迁移与异常清理 */}
          <section className="bg-white rounded-xl border border-zinc-200/90 flex flex-col justify-between">
            <div className="flex flex-col gap-3 p-5 pb-4">
              <div className="flex flex-col gap-1">
                <h2 className="text-[16px] font-semibold text-zinc-900">
                  游戏官方模组目录迁移与异常清理
                </h2>
                <p className="text-[12px] text-zinc-500 tabular-nums">
                  {health.managed_at_risk_count} 项官方目录未迁移备份 · {health.temp_remnants.length}{' '}
                  项临时内容 · {health.ghost_library_entries.length} 条失效索引记录
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={busyAction !== null || health.managed_at_risk_count === 0}
                  onClick={() => void onRescueOfficialDir()}
                  className="h-8 px-4 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white text-[12px] font-medium transition-colors tabular-nums disabled:opacity-50"
                >
                  {busyAction === 'rescue'
                    ? '迁移备份中...'
                    : `一键迁移备份 (${health.managed_at_risk_count})`}
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null || health.temp_remnants.length === 0}
                  onClick={() => void onCleanupTemp()}
                  className="h-8 px-4 rounded-full bg-white border border-zinc-200/90 text-zinc-800 hover:bg-zinc-100 text-[12px] font-medium transition-colors disabled:opacity-50"
                >
                  清理临时内容 ({health.temp_remnants.length})
                </button>
              </div>
            </div>

            <div className="border-t border-zinc-100 flex-1 flex flex-col">
              <div className="divide-y divide-zinc-100">
                {officialAtRiskMods.length === 0 && health.temp_remnants.length === 0 ? (
                  <div className="px-5 py-6 text-[12px] text-zinc-400 flex items-center justify-between">
                    <span>游戏官方模组目录无未迁移备份项或临时内容。</span>
                    {health.ghost_library_entries.length > 0 && (
                      <span className="px-2 py-0.5 rounded bg-zinc-100 text-zinc-600 text-[11px] tabular-nums">
                        {health.ghost_library_entries.length} 条失效索引记录
                      </span>
                    )}
                  </div>
                ) : (
                  <>
                    {officialAtRiskMods.slice(0, 4).map((mod) => (
                      <div
                        key={mod.key}
                        className="px-5 py-2.5 flex items-center justify-between gap-3 hover:bg-[#FAFAFA] transition-colors"
                      >
                        <span className="text-[13px] text-zinc-900 truncate">
                          {mod.ugc_id ? `${mod.ugc_id} · ` : ''}
                          {mod.name}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-600 text-[11px] font-medium shrink-0">
                          易被游戏清空
                        </span>
                      </div>
                    ))}
                    {health.temp_remnants.slice(0, 3).map((remnant) => (
                      <div
                        key={remnant}
                        className="px-5 py-2.5 flex items-center justify-between gap-3 hover:bg-[#FAFAFA] transition-colors"
                      >
                        <span className="text-[13px] text-zinc-900 truncate font-mono">{remnant}</span>
                        <span className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200/80 text-amber-700 text-[11px] font-medium shrink-0">
                          临时目录
                        </span>
                      </div>
                    ))}
                  </>
                )}
              </div>

              {health.ghost_library_entries.length > 0 && (
                <div className="mt-auto border-t border-zinc-100">
                  <div className="px-5 py-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
                    <span className="text-[12px] text-zinc-500 tabular-nums min-w-0 flex-1">
                      <strong className="font-medium text-zinc-700 tabular-nums">
                        {health.ghost_library_entries.length} 条
                      </strong>{' '}
                      游戏官方失效索引记录（仅提示：游戏内置管理器历史残留，不影响安全库运行）
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowGhosts((v) => !v)}
                      className="h-6 px-2.5 rounded-full bg-white border border-zinc-200/90 text-zinc-700 hover:bg-zinc-100 text-[11px] font-medium transition-colors shrink-0"
                    >
                      {showGhosts ? '收起明细' : '展开明细'}
                    </button>
                  </div>
                  {showGhosts && (
                    <div className="max-h-40 overflow-y-auto divide-y divide-zinc-100 border-t border-zinc-100">
                      {health.ghost_library_entries.map((entry, index) => (
                        <div
                          key={`${entry.mod_id ?? 'ghost'}-${index}`}
                          className="px-5 py-2 flex items-center justify-between gap-3"
                        >
                          <span className="text-[12px] text-zinc-900 truncate">
                            {entry.name || `Mod #${entry.mod_id}`}
                          </span>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="px-2 py-0.5 rounded bg-zinc-100 text-zinc-600 text-[11px] font-medium">
                              {entry.status}
                            </span>
                            <span
                              className="text-[11px] text-zinc-400 font-mono truncate max-w-[160px]"
                              title={entry.folder}
                            >
                              {entry.folder}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* 卡片 3：模组配置快照历史 */}
          <section className="bg-white rounded-xl border border-zinc-200/90 flex flex-col justify-between">
            <div className="flex flex-col gap-3 p-5 pb-4">
              <div className="flex flex-col gap-1 min-w-0">
                <h2 className="text-[16px] font-semibold text-zinc-900">
                  模组配置快照历史
                </h2>
                <p className="text-[12px] text-zinc-500 tabular-nums">
                  每次修改模组开关或加载顺序前自动保存（最多 30 份），异常时可一键回滚 · 已存 {backups.length} 份
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void onCreateBackup()}
                  className="h-8 px-3.5 rounded-full bg-white border border-zinc-200/90 text-zinc-800 hover:bg-zinc-100 text-[12px] font-medium transition-colors shrink-0 disabled:opacity-50"
                >
                  {busyAction === 'backup' ? '备份中...' : '立即备份'}
                </button>
              </div>
            </div>

            <div className="border-t border-zinc-100 divide-y divide-zinc-100">
              {backups.length === 0 ? (
                <div className="px-5 py-6 text-[12px] text-zinc-400">
                  暂无历史快照，点击右上角「立即备份」创建首份快照。
                </div>
              ) : (
                backups.slice(0, 6).map((b, i) => (
                  <div
                    key={b.filename}
                    className="px-5 py-2.5 flex items-center justify-between gap-3 hover:bg-[#FAFAFA] transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          i === 0 ? 'bg-emerald-500' : 'bg-zinc-900'
                        }`}
                      />
                      <span className="text-[13px] text-zinc-900 tabular-nums truncate">
                        {formatDateTime(b.created_at)}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-zinc-100 text-zinc-600 text-[11px] shrink-0">
                        {i === 0 ? '最新快照' : '历史快照'}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-[12px] text-zinc-400 tabular-nums">
                        {formatBytes(b.size_bytes)}
                      </span>
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => setConfirmRollback(b)}
                        className="h-6 px-2.5 rounded-full bg-white border border-zinc-200/90 text-zinc-800 hover:bg-zinc-100 text-[11px] font-medium transition-colors"
                      >
                        回滚
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* 卡片 4：零引用模组清理 */}
          <section className="bg-white rounded-xl border border-zinc-200/90 flex flex-col justify-between">
            <div className="flex flex-col gap-3 p-5 pb-4">
              <div className="flex flex-col gap-1">
                <h2 className="text-[16px] font-semibold text-zinc-900">零引用模组清理</h2>
                <p className="text-[12px] text-zinc-500 tabular-nums">
                  检测到 {orphanItems.length} 个零引用模组 · 可释放 {formatBytes(orphanTotalBytes)}
                </p>
                <p className="text-[11px] text-zinc-400">
                  仅列出未被任何存档或 Canvas 预设引用的安全库模组，清理前需二次确认
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={busyAction !== null || effectiveSelectedIds.length === 0}
                  onClick={() => {
                    setDeleteBackup(true);
                    setConfirmCleanOrphans(true);
                  }}
                  className="h-8 px-3.5 rounded-full bg-white border border-rose-500 text-rose-600 hover:bg-rose-50 text-[12px] font-medium transition-colors shrink-0 tabular-nums disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  清理选中 ({effectiveSelectedIds.length})
                </button>
              </div>
            </div>

            <div className="border-t border-zinc-100 divide-y divide-zinc-100">
              {orphanItems.length === 0 ? (
                <div className="px-5 py-6 text-[12px] text-zinc-400 flex items-center justify-between gap-3">
                  <span>当前没有零引用模组。</span>
                  <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[11px] font-medium shrink-0">
                    状态正常
                  </span>
                </div>
              ) : (
                orphanItems.slice(0, 8).map((item) => (
                  <label
                    key={item.item_id}
                    className="px-5 py-2.5 flex items-center justify-between gap-3 hover:bg-[#FAFAFA] transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={selectedOrphans.has(item.item_id)}
                        onChange={() => toggleOrphan(item.item_id)}
                        className="w-4 h-4 rounded border-zinc-300 accent-zinc-900"
                      />
                      <span className="text-[13px] text-zinc-900 truncate">
                        {item.display_name || item.project_name}
                      </span>
                      <span className="text-[12px] text-zinc-400 tabular-nums shrink-0">
                        ({formatBytes(item.size_bytes)})
                      </span>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-zinc-100 text-zinc-600 text-[11px] shrink-0">
                      无存档/预设引用
                    </span>
                  </label>
                ))
              )}
            </div>
          </section>
        </div>
      </div>

      {/* 回滚确认弹窗 */}
      <ConfirmDialog
        open={confirmRollback !== null}
        title="回滚模组配置快照"
        description={`确定将当前模组启用与排序配置 恢复为「${
          confirmRollback ? formatDateTime(confirmRollback.created_at) : ''
        }」吗？回滚前会自动为当前状态保存一份新快照。`}
        confirmLabel="确认回滚"
        confirmTone="amber"
        busy={busyAction !== null}
        onCancel={() => setConfirmRollback(null)}
        onConfirm={() => {
          if (!confirmRollback) return;
          const filename = confirmRollback.filename;
          setConfirmRollback(null);
          void onRestoreBackup(filename);
        }}
      />

      {/* 零引用模组清理确认弹窗 */}
      <ConfirmDialog
        open={confirmCleanOrphans}
        title={`清理 ${effectiveSelectedIds.length} 个零引用模组`}
        description={
          deleteBackup
            ? '这些模组未被任何本地存档或 Canvas 预设引用。确认后将从游戏目录移除，并永久删除安全库原件备份。'
            : '将从游戏目录卸载并设为停用，同时保留安全库原件备份（不会触发修复/恢复提示）。'
        }
        confirmLabel="确认清理"
        confirmTone={deleteBackup ? 'danger' : 'primary'}
        busy={busyAction !== null}
        onCancel={() => setConfirmCleanOrphans(false)}
        onConfirm={() => {
          const ids = [...effectiveSelectedIds];
          setConfirmCleanOrphans(false);
          void onCleanupOrphans(ids, deleteBackup);
        }}
      >
        <label className="flex items-center gap-2 text-zinc-900">
          <input
            type="checkbox"
            checked={deleteBackup}
            onChange={(event) => setDeleteBackup(event.target.checked)}
            className="accent-zinc-900"
          />
          同时删除安全库备份
        </label>
      </ConfirmDialog>
    </div>
  );
}
