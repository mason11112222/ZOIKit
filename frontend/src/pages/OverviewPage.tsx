import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  FileArchive,
  History,
  Package,
  Puzzle,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type {
  DownloadStatusResponse,
  ModProfileRecord,
  NavTab,
  ScanSnapshot,
  VaultItemRecord,
} from '../types';

interface OverviewPageProps {
  snapshot: ScanSnapshot;
  profiles: ModProfileRecord[];
  downloadStatus: DownloadStatusResponse | null;
  busyAction: string | null;
  onNavigate: (tab: NavTab) => void;
  onFixAllIssues: () => Promise<void>;
  onDeployVaultItem: (item: VaultItemRecord) => Promise<void>;
  onApplyProfile: (profile: ModProfileRecord) => Promise<void>;
  onSyncCurseForge: () => Promise<void>;
  onBackupModstate: () => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatRelativeTime(iso: string): string {
  if (!iso) return '未知';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso.slice(0, 16).replace('T', ' ');
  const diffSec = Math.max(0, Math.floor((Date.now() - parsed) / 1000));
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  const d = new Date(parsed);
  return `${d.getMonth() + 1}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function OverviewPage({
  snapshot,
  profiles,
  downloadStatus,
  busyAction,
  onNavigate,
  onFixAllIssues,
  onDeployVaultItem,
  onApplyProfile,
  onSyncCurseForge,
  onBackupModstate,
}: OverviewPageProps) {
  const [showIssueDetail, setShowIssueDetail] = useState(false);

  const { health, saves, vault_items, mods } = snapshot;
  const issueCount = health.vault_drift_count + health.managed_at_risk_count;

  const mainSave = useMemo(
    () => saves.find((s) => s.is_main) ?? saves[0] ?? null,
    [saves],
  );

  const mainSaveMissingMods = useMemo(
    () => (mainSave ? mainSave.mods.filter((m) => m.presence === 'missing') : []),
    [mainSave],
  );

  const savePercent = useMemo(() => {
    if (!health.main_save_total_mods) return 100;
    return Math.round((health.main_save_installed_mods / health.main_save_total_mods) * 1000) / 10;
  }, [health.main_save_installed_mods, health.main_save_total_mods]);

  const activeProfile = useMemo(
    () => profiles.find((p) => p.is_active) ?? null,
    [profiles],
  );

  const enabledModCount = useMemo(
    () => mods.filter((m) => m.presence !== 'missing' && m.enabled).length,
    [mods],
  );

  const totalVaultBytes = useMemo(
    () => vault_items.reduce((sum, item) => sum + (item.size_bytes || 0), 0),
    [vault_items],
  );

  const directMissingCount = health.direct_downloadable_missing_count;
  const webMissingCount = Math.max(0, health.missing_cf_mods - directMissingCount);

  const recentVaultItems = useMemo(() => {
    return [...vault_items]
      .sort((a, b) => (b.ingested_at || '').localeCompare(a.ingested_at || ''))
      .slice(0, 6);
  }, [vault_items]);

  const driftedItems = useMemo(
    () => vault_items.filter((i) => i.enabled && !i.deployed),
    [vault_items],
  );

  const atRiskMods = useMemo(
    () => mods.filter((m) => m.presence === 'managed_at_risk'),
    [mods],
  );

  const batch = downloadStatus?.batch ?? null;
  const activeDownloadItem = useMemo(() => {
    if (!batch) return null;
    return (
      batch.items.find((i) => i.status === 'downloading' || i.status === 'ingesting') ??
      batch.items.find((i) => i.status === 'queued') ??
      batch.items[0] ??
      null
    );
  }, [batch]);

  const queuedItems = useMemo(() => {
    if (!batch) return [];
    return batch.items
      .filter((i) => i.status === 'queued' && i.ugc_id !== activeDownloadItem?.ugc_id)
      .slice(0, 2);
  }, [batch, activeDownloadItem]);

  return (
    <div className="px-8 py-6">
      <div className="max-w-[1160px] mx-auto flex flex-col gap-5">
        {/* 区块 A — 开玩前体检卡 */}
        {issueCount > 0 ? (
          <section className="bg-amber-50/40 border border-amber-200/80 rounded-xl px-5 py-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-amber-100/80 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5 text-amber-600" />
                </div>
                <div className="flex flex-col gap-0.5 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-[14px] font-semibold text-zinc-900 tabular-nums">
                      开玩前体检：发现 {issueCount} 项异常待处理
                    </h2>
                    <span className="text-[11px] text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full font-medium">
                      modstate.json 已同步
                    </span>
                  </div>
                  <p className="text-[12px] text-zinc-600">
                    {health.vault_drift_count > 0 && (
                      <>
                        安全库有{' '}
                        <strong className="font-medium text-zinc-900 tabular-nums">
                          {health.vault_drift_count} 项
                        </strong>{' '}
                        已丢失需修复
                        {health.managed_at_risk_count > 0 ? '，' : ''}
                      </>
                    )}
                    {health.managed_at_risk_count > 0 && (
                      <>
                        游戏官方模组目录有{' '}
                        <strong className="font-medium text-zinc-900 tabular-nums">
                          {health.managed_at_risk_count} 项
                        </strong>{' '}
                        尚未迁移备份至安全库
                      </>
                    )}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowIssueDetail((v) => !v)}
                  className="h-[32px] px-3.5 rounded-full bg-white border border-zinc-200/90 hover:bg-zinc-50 hover:border-zinc-300 text-zinc-700 text-[12px] font-medium transition-colors"
                >
                  {showIssueDetail ? '收起明细' : '查看明细'}
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void onFixAllIssues()}
                  className="h-[32px] px-4 rounded-full bg-amber-600 hover:bg-amber-700 text-white text-[12px] font-medium flex items-center gap-1.5 transition-colors disabled:opacity-60 tabular-nums"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{busyAction === 'fix-all' ? '处理中...' : `一键处理 ${issueCount} 项异常`}</span>
                </button>
              </div>
            </div>

            {showIssueDetail && (
              <div className="pt-3 border-t border-amber-200/60 grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[12px]">
                {driftedItems.map((item) => (
                  <div
                    key={item.item_id}
                    className="px-3 py-2 rounded-lg bg-white/80 border border-amber-200/60 flex items-center justify-between gap-2"
                  >
                    <span className="text-zinc-800 truncate">{item.display_name || item.project_name}</span>
                    <span className="text-[11px] text-amber-700 shrink-0">部署缺失 · 待修复</span>
                  </div>
                ))}
                {atRiskMods.map((mod) => (
                  <div
                    key={mod.key}
                    className="px-3 py-2 rounded-lg bg-white/80 border border-rose-200/70 flex items-center justify-between gap-2"
                  >
                    <span className="text-zinc-800 truncate">{mod.name}</span>
                    <span className="text-[11px] text-rose-600 shrink-0">官方目录 · 未迁移备份</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        ) : mainSaveMissingMods.length > 0 || health.missing_cf_mods > 0 ? (
          <section className="bg-zinc-50 border border-zinc-200/90 rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-amber-50 border border-amber-200/70 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-amber-600" />
              </div>
              <div className="flex flex-col gap-0.5 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-[14px] font-semibold text-zinc-900 tabular-nums">
                    安全库部署正常，仍有 {health.missing_cf_mods} 项缺失前置待补齐
                  </h2>
                  <span className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200/70 px-2 py-0.5 rounded-full font-medium">
                    modstate.json 已同步
                  </span>
                </div>
                <p className="text-[12px] text-zinc-600 tabular-nums">
                  主存档当前缺 {mainSaveMissingMods.length} 项模组 · 安全库 {health.vault_deployed} /{' '}
                  {health.vault_total} 项处于防清空部署状态
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('missing')}
              className="bg-zinc-900 hover:bg-zinc-800 text-white rounded-full h-[32px] px-4 text-[12px] font-medium transition-colors shrink-0"
            >
              前往缺失补齐
            </button>
          </section>
        ) : (
          <section className="bg-emerald-50/50 border border-emerald-200/80 rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-9 h-9 rounded-lg bg-emerald-100/80 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5 text-emerald-600" />
              </div>
              <div className="flex flex-col gap-0.5">
                <div className="flex items-center gap-2">
                  <h2 className="text-[14px] font-semibold text-zinc-900">
                    开玩前体检通过：安全库与模组部署全部就绪
                  </h2>
                  <span className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200/70 px-2 py-0.5 rounded-full font-medium">
                    modstate.json 已同步
                  </span>
                </div>
                <p className="text-[12px] text-zinc-600 tabular-nums">
                  安全库 {health.vault_deployed} / {health.vault_total} 项处于防清空部署状态
                  {health.game_version ? ` · 游戏版本 ${health.game_version}` : ''}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('backup-repair')}
              className="h-[32px] px-3.5 rounded-full bg-white border border-zinc-200/90 hover:bg-zinc-50 hover:border-zinc-300 text-zinc-700 text-[12px] font-medium transition-colors"
            >
              前往备份与修复
            </button>
          </section>
        )}

        {/* 区块 B — 4 列等宽可悬浮放大展开的入口卡片 */}
        <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {/* 卡片 1：存档完整度 */}
          <div className="relative h-[126px] group hover:z-30">
            <div
              onClick={() => onNavigate('saves')}
              className="absolute inset-x-0 top-0 min-h-full bg-white border border-zinc-200/90 group-hover:border-zinc-300 rounded-xl p-4 flex flex-col justify-between cursor-pointer transition-all duration-200 ease-out group-hover:scale-[1.06] group-hover:-translate-y-1"
            >
              <div className="flex flex-col gap-2.5">
                <div className="flex items-center justify-between w-full">
                  <span className="text-[13px] font-medium text-zinc-500 group-hover:text-zinc-900 transition-colors">
                    存档完整度
                  </span>
                  <ArrowRight className="w-4 h-4 text-zinc-300 group-hover:text-zinc-700 group-hover:translate-x-0.5 transition-all" />
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-[22px] font-semibold tracking-tight text-zinc-900 tabular-nums">
                      {health.main_save_installed_mods} / {health.main_save_total_mods}
                    </span>
                    <span className="text-[12px] font-medium text-zinc-400 tabular-nums">
                      {savePercent}%
                    </span>
                  </div>
                  <span className="text-[11px] text-zinc-400 shrink-0 tabular-nums">
                    {mainSaveMissingMods.length > 0 ? `缺 ${mainSaveMissingMods.length} 前置` : '全部就绪'}
                  </span>
                </div>
                <div className="flex flex-col gap-1.5 w-full">
                  <div className="w-full h-[4px] rounded-full bg-zinc-100 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-zinc-900 transition-all duration-300"
                      style={{ width: `${Math.min(100, savePercent)}%` }}
                    />
                  </div>
                  <span
                    className="text-[11px] text-zinc-400 truncate"
                    title={health.main_save_id ? `存档目录：${health.main_save_id}` : undefined}
                  >
                    上次扫描：{formatRelativeTime(snapshot.scanned_at)}
                    {health.main_save_id ? ` · 主存档 ${health.main_save_id}` : ''}
                  </span>
                </div>
              </div>

              <div className="grid grid-rows-[0fr] group-hover:grid-rows-[1fr] transition-all duration-200 ease-out">
                <div className="overflow-hidden">
                  <div className="pt-3 mt-3 border-t border-zinc-100 flex flex-col gap-1.5 text-[11px] text-zinc-500">
                    {mainSaveMissingMods.length > 0 ? (
                      <>
                        {mainSaveMissingMods.slice(0, 2).map((mod) => (
                          <div key={mod.key} className="flex items-center justify-between gap-2">
                            <span className="truncate text-zinc-700">{mod.friendly_name}</span>
                            <span className="text-rose-500 shrink-0">缺失</span>
                          </div>
                        ))}
                        <span className="text-zinc-400 pt-0.5">
                          {mainSaveMissingMods.length > 2
                            ? `另有 ${mainSaveMissingMods.length - 2} 项前置依赖，点击前往查看 →`
                            : '点击查看存档依赖明细 →'}
                        </span>
                      </>
                    ) : (
                      <span className="text-emerald-700">主存档全部模组均已落盘，点击查看明细 →</span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 卡片 2：安全库备份与修复 */}
          <div className="relative h-[126px] group hover:z-30">
            <div
              onClick={() => onNavigate('backup-repair')}
              className="absolute inset-x-0 top-0 min-h-full bg-white border border-zinc-200/90 group-hover:border-zinc-300 rounded-xl p-4 flex flex-col justify-between cursor-pointer transition-all duration-200 ease-out group-hover:scale-[1.06] group-hover:-translate-y-1"
            >
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between w-full">
                  <span className="text-[13px] font-medium text-zinc-500 group-hover:text-zinc-900 transition-colors">
                    安全库备份与修复
                  </span>
                  <ArrowRight className="w-4 h-4 text-zinc-300 group-hover:text-zinc-700 group-hover:translate-x-0.5 transition-all" />
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[22px] font-semibold tracking-tight text-zinc-900 tabular-nums">
                    {health.vault_deployed} 已部署
                  </span>
                  {health.vault_drift_count > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 text-[11px] font-medium tabular-nums">
                      {health.vault_drift_count} 项待修复
                    </span>
                  )}
                </div>
                <span className="text-[12px] text-zinc-400">防清空部署保护中</span>
              </div>

              <div className="grid grid-rows-[0fr] group-hover:grid-rows-[1fr] transition-all duration-200 ease-out">
                <div className="overflow-hidden">
                  <div className="pt-3 mt-3 border-t border-zinc-100 flex flex-col gap-1.5 text-[11px] text-zinc-500">
                    <div className="flex items-center justify-between">
                      <span>游戏官方模组目录</span>
                      <span
                        className={`font-medium tabular-nums ${
                          health.managed_at_risk_count > 0 ? 'text-rose-600' : 'text-emerald-700'
                        }`}
                      >
                        {health.managed_at_risk_count > 0
                          ? `${health.managed_at_risk_count} 项未迁移备份`
                          : '无待迁移备份项'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span>安全库总计</span>
                      <span className="text-zinc-700 tabular-nums">
                        {health.vault_total} 项 · {formatBytes(totalVaultBytes)}
                      </span>
                    </div>
                    <span className="text-zinc-400 pt-0.5">点击管理备份与修复 →</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 卡片 3：当前配置集（悬浮可原地切换） */}
          <div className="relative h-[126px] group hover:z-30">
            <div
              onClick={() => onNavigate('profiles')}
              className="absolute inset-x-0 top-0 min-h-full bg-white border border-zinc-200/90 group-hover:border-zinc-300 rounded-xl p-4 flex flex-col justify-between cursor-pointer transition-all duration-200 ease-out group-hover:scale-[1.06] group-hover:-translate-y-1"
            >
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between w-full">
                  <span className="text-[13px] font-medium text-zinc-500 group-hover:text-zinc-900 transition-colors">
                    当前配置集
                  </span>
                  <ArrowRight className="w-4 h-4 text-zinc-300 group-hover:text-zinc-700 group-hover:translate-x-0.5 transition-all" />
                </div>
                <div className="flex items-baseline gap-2 min-w-0">
                  <span className="text-[20px] font-semibold tracking-tight text-zinc-900 truncate">
                    {activeProfile ? activeProfile.name : '默认配置'}
                  </span>
                </div>
                <span className="text-[12px] text-zinc-400 tabular-nums">
                  已启用 {activeProfile ? activeProfile.enabled_mods : enabledModCount} Mod · 共{' '}
                  {profiles.length} 套配置集
                </span>
              </div>

              <div className="grid grid-rows-[0fr] group-hover:grid-rows-[1fr] transition-all duration-200 ease-out">
                <div className="overflow-hidden">
                  <div
                    className="pt-3 mt-3 border-t border-zinc-100 flex flex-col gap-1"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span className="text-[10px] font-medium text-zinc-400 mb-0.5">快速切换方案</span>
                    {profiles.length > 0 ? (
                      profiles.slice(0, 4).map((profile) => (
                        <button
                          key={profile.profile_id}
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void onApplyProfile(profile)}
                          className={`w-full px-2 py-1 rounded-full flex items-center justify-between text-[11px] transition-colors ${
                            profile.is_active
                              ? 'bg-zinc-100 text-zinc-900 font-medium'
                              : 'text-zinc-700 hover:bg-zinc-100'
                          }`}
                        >
                          <span className="truncate">{profile.name}</span>
                          <span className="text-zinc-400 tabular-nums shrink-0 ml-2">
                            {profile.enabled_mods} Mod
                          </span>
                        </button>
                      ))
                    ) : (
                      <span className="text-[11px] text-zinc-400">暂无配置集，点击前往创建 →</span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 卡片 4：缺失补齐中心 */}
          <div className="relative h-[126px] group hover:z-30">
            <div
              onClick={() => onNavigate('missing')}
              className="absolute inset-x-0 top-0 min-h-full bg-white border border-zinc-200/90 group-hover:border-zinc-300 rounded-xl p-4 flex flex-col justify-between cursor-pointer transition-all duration-200 ease-out group-hover:scale-[1.06] group-hover:-translate-y-1"
            >
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between w-full">
                  <span className="text-[13px] font-medium text-zinc-500 group-hover:text-zinc-900 transition-colors">
                    缺失补齐中心
                  </span>
                  <ArrowRight className="w-4 h-4 text-zinc-300 group-hover:text-zinc-700 group-hover:translate-x-0.5 transition-all" />
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="text-[22px] font-semibold tracking-tight text-zinc-900 tabular-nums">
                    {health.missing_cf_mods} 项缺失
                  </span>
                </div>
                <span className="text-[12px] text-zinc-400 tabular-nums">
                  {directMissingCount} 可直链下载 · {webMissingCount} 需网页获取
                </span>
              </div>

              <div className="grid grid-rows-[0fr] group-hover:grid-rows-[1fr] transition-all duration-200 ease-out">
                <div className="overflow-hidden">
                  <div className="pt-3 mt-3 border-t border-zinc-100 flex flex-col gap-1.5 text-[11px] text-zinc-500">
                    <div className="flex items-center justify-between">
                      <span>Canvas 预设缺失资产</span>
                      <span className="text-zinc-700 font-medium tabular-nums">
                        {health.missing_textures_count} 贴图 · {health.missing_3d_count} 3D
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span>CurseForge API 状态</span>
                      <span className="text-zinc-700">
                        {health.cf_api_key_configured ? '已配置' : '未配置'}
                      </span>
                    </div>
                    <span className="text-zinc-400 pt-0.5">点击进入批量补齐 →</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 区块 C — 两栏非对称网格 (左侧 2/3，右侧 1/3) */}
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* 左侧面板 (2/3)：最近入库与状态动态 */}
          <div className="lg:col-span-2 bg-white border border-zinc-200/90 rounded-xl flex flex-col">
            <div className="px-5 py-3.5 border-b border-zinc-100 flex items-center justify-between">
              <h3 className="text-[14px] font-semibold text-zinc-900">最近入库与状态动态</h3>
              <button
                type="button"
                onClick={() => onNavigate('local-mods')}
                className="text-[12px] text-zinc-500 hover:text-zinc-900 transition-colors"
              >
                查看全部
              </button>
            </div>

            {recentVaultItems.length === 0 ? (
              <div className="px-5 py-12 text-center text-[13px] text-zinc-400">
                安全库暂无已备份模组，可前往「本地模组」拖入备份或从「CurseForge 商店」一键安装。
              </div>
            ) : (
              <div className="divide-y divide-zinc-100">
                {recentVaultItems.map((item) => {
                  const needsRepair = item.enabled && !item.deployed;
                  const sourceTag =
                    item.kind === 'pak'
                      ? '独立 .pak 模组'
                      : item.ugc_id
                        ? 'CurseForge 备份'
                        : '本地入库';
                  return (
                    <div
                      key={item.item_id}
                      className={`group px-5 py-3 flex items-center justify-between gap-4 transition-colors ${
                        needsRepair ? 'hover:bg-amber-50/40' : 'hover:bg-zinc-50/80'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {item.kind === 'pak' ? (
                          <FileArchive
                            className={`w-4 h-4 shrink-0 ${
                              needsRepair ? 'text-amber-500' : 'text-zinc-400'
                            }`}
                          />
                        ) : item.ugc_id ? (
                          <Puzzle
                            className={`w-4 h-4 shrink-0 ${
                              needsRepair ? 'text-amber-500' : 'text-zinc-400'
                            }`}
                          />
                        ) : (
                          <Package
                            className={`w-4 h-4 shrink-0 ${
                              needsRepair ? 'text-amber-500' : 'text-zinc-400'
                            }`}
                          />
                        )}
                        <span className="text-[13px] font-medium text-zinc-800 truncate">
                          {item.display_name || item.project_name}
                        </span>
                      </div>

                      <div className="flex items-center gap-4 shrink-0">
                        <span className="px-2 py-0.5 rounded bg-zinc-100 text-zinc-600 text-[11px]">
                          {sourceTag}
                        </span>
                        <span className="text-[12px] text-zinc-400 w-20 text-right tabular-nums">
                          {formatRelativeTime(item.ingested_at)}
                        </span>
                        <div className="w-20 flex items-center justify-end">
                          {needsRepair ? (
                            <>
                              <span
                                className="w-2 h-2 rounded-full bg-amber-500 ring-4 ring-amber-500/15 group-hover:hidden"
                                title="待修复"
                              />
                              <button
                                type="button"
                                disabled={busyAction !== null}
                                onClick={() => void onDeployVaultItem(item)}
                                className="hidden group-hover:inline-flex items-center px-2.5 py-0.5 rounded-full bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-medium transition-colors"
                              >
                                立即修复
                              </button>
                            </>
                          ) : item.enabled ? (
                            <span
                              className="w-2 h-2 rounded-full bg-emerald-500"
                              title="已启用"
                            />
                          ) : (
                            <span
                              className="w-2 h-2 rounded-full bg-zinc-300"
                              title="已停用"
                            />
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 右侧栏 (1/3) */}
          <div className="lg:col-span-1 flex flex-col gap-5">
            {/* 上方卡片：后台下载队列 */}
            <div className="bg-white border border-zinc-200/90 rounded-xl p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between px-1">
                <h3 className="text-[14px] font-semibold text-zinc-900">后台下载队列</h3>
                {batch ? (
                  <span className="text-[11px] font-medium text-zinc-400 tabular-nums">
                    {batch.completed} / {batch.total}
                  </span>
                ) : (
                  <span className="text-[11px] text-zinc-400">空闲</span>
                )}
              </div>

              {batch && activeDownloadItem ? (
                <div className="flex flex-col gap-2.5 px-1">
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between text-[12px] gap-2">
                      <span className="font-medium text-zinc-800 truncate">
                        {activeDownloadItem.name}
                      </span>
                      <span className="text-zinc-500 tabular-nums shrink-0">
                        {activeDownloadItem.total_bytes && activeDownloadItem.total_bytes > 0
                          ? `${Math.min(
                              100,
                              Math.round(
                                (activeDownloadItem.bytes_downloaded /
                                  activeDownloadItem.total_bytes) *
                                  100,
                              ),
                            )}%`
                          : activeDownloadItem.status === 'completed'
                            ? '已完成'
                            : activeDownloadItem.status === 'ingesting'
                              ? '入库中'
                              : activeDownloadItem.status === 'failed'
                                ? '失败'
                                : '处理中'}
                      </span>
                    </div>
                    <div className="w-full h-[4px] rounded-full bg-zinc-100 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-zinc-900 transition-all duration-300"
                        style={{
                          width: `${
                            batch.total > 0
                              ? Math.round(((batch.completed + batch.failed + batch.skipped) / batch.total) * 100)
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-zinc-400 tabular-nums">
                      <span>
                        已完成 {batch.completed} · 跳过 {batch.skipped} · 失败 {batch.failed}
                      </span>
                      <button
                        type="button"
                        onClick={() => onNavigate('missing')}
                        className="text-zinc-600 hover:text-zinc-900"
                      >
                        详情
                      </button>
                    </div>
                  </div>

                  {queuedItems.map((q) => (
                    <div
                      key={q.ugc_id}
                      className="pt-2 border-t border-zinc-100 flex items-center justify-between text-[12px]"
                    >
                      <span className="text-zinc-500 truncate pr-2">{q.name}</span>
                      <span className="text-[11px] text-zinc-400 shrink-0">排队中</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="px-1 py-3 flex items-center justify-between text-[12px] text-zinc-400">
                  <span>当前无进行中的下载任务</span>
                  {health.missing_cf_mods > 0 && (
                    <button
                      type="button"
                      onClick={() => onNavigate('missing')}
                      className="h-7 px-3 rounded-full bg-zinc-100 hover:bg-zinc-200/70 text-zinc-700 text-[11px] font-medium transition-colors"
                    >
                      去补齐
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* 下方卡片：维护快捷动作 */}
            <div className="bg-white border border-zinc-200/90 rounded-xl p-4 flex flex-col gap-2">
              <h3 className="text-[14px] font-semibold text-zinc-900 px-1 mb-1">维护快捷动作</h3>
              <div className="flex flex-col gap-0.5">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void onSyncCurseForge()}
                  className="w-full px-2.5 py-2 rounded-lg hover:bg-zinc-50 flex items-center justify-between text-left transition-colors group disabled:opacity-50"
                >
                  <div className="flex items-center gap-2.5">
                    <RefreshCw
                      className={`w-4 h-4 text-zinc-400 group-hover:text-zinc-700 ${
                        busyAction === 'sync-cf' ? 'animate-spin' : ''
                      }`}
                    />
                    <span className="text-[13px] text-zinc-700 group-hover:text-zinc-900">
                      同步 CurseForge 元数据
                    </span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-zinc-300 group-hover:text-zinc-500" />
                </button>

                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void onBackupModstate()}
                  className="w-full px-2.5 py-2 rounded-lg hover:bg-zinc-50 flex items-center justify-between text-left transition-colors group disabled:opacity-50"
                >
                  <div className="flex items-center gap-2.5">
                    <History className="w-4 h-4 text-zinc-400 group-hover:text-zinc-700" />
                    <span className="text-[13px] text-zinc-700 group-hover:text-zinc-900">
                      立即备份 modstate.json
                    </span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-zinc-300 group-hover:text-zinc-500" />
                </button>

                <button
                  type="button"
                  onClick={() => onNavigate('backup-repair')}
                  className="w-full px-2.5 py-2 rounded-lg hover:bg-zinc-50 flex items-center justify-between text-left transition-colors group"
                >
                  <div className="flex items-center gap-2.5">
                    <Trash2 className="w-4 h-4 text-zinc-400 group-hover:text-zinc-700" />
                    <span className="text-[13px] text-zinc-700 group-hover:text-zinc-900">
                      扫描并清理零引用模组
                      {health.orphan_vault_count > 0 ? ` (${health.orphan_vault_count})` : ''}
                    </span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-zinc-300 group-hover:text-zinc-500" />
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
