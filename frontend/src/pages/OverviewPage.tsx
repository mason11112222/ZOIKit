import type { ReactNode } from 'react';
import {
  ArchiveRestore,
  ExternalLink,
  FolderCheck,
  HardDrive,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  TriangleAlert,
  Wrench,
} from 'lucide-react';
import type {
  GhostLibraryEntry,
  HealthSummary,
  PathsStatus,
  ScanSnapshot,
} from '../types';

type TabId = 'overview' | 'saves' | 'gallery' | 'missing' | 'vault' | 'profiles';

interface OverviewPageProps {
  snapshot: ScanSnapshot;
  busyAction: string | null;
  onRestoreVault: () => Promise<void>;
  onRescueManaged: () => Promise<void>;
  onBackupModstate: () => Promise<void>;
  onSyncCurseForge: () => Promise<void>;
  onOpenSettings: () => void;
  onNavigate: (tab: TabId) => void;
}

const CARD = 'rounded-xl border border-white/10 bg-[#181A1F]';
const ELEVATED = 'rounded-lg border border-white/10 bg-[#20232A]';
const PRIMARY_BTN =
  'inline-flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[#E86F51] px-3 text-xs font-medium text-white transition hover:bg-[#D85E40] disabled:cursor-not-allowed disabled:opacity-50';
const ALERT_BTN =
  'inline-flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-white/10 bg-[#20232A] px-3 text-xs font-medium text-[#ECEEF2] transition hover:border-white/20 hover:bg-[#262A32]';

function ratio(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((part / total) * 100)));
}

function Spinner() {
  return <RefreshCw className="size-3.5 animate-spin" />;
}

function ProgressBar({
  value,
  tone = 'emerald',
}: {
  value: number;
  tone?: 'emerald' | 'amber' | 'rose' | 'terracotta';
}) {
  const fill: Record<string, string> = {
    emerald: 'bg-[#3FB984]',
    amber: 'bg-[#E5A93B]',
    rose: 'bg-[#E05A5A]',
    terracotta: 'bg-[#E86F51]',
  };
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
      <div
        className={`h-full rounded-full transition-[width] duration-500 ${fill[tone]}`}
        style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
      />
    </div>
  );
}

function SectionCard({
  title,
  icon,
  meta,
  children,
}: {
  title: string;
  icon: ReactNode;
  meta?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={`${CARD} flex flex-col`}>
      <header className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-[#20232A] text-[#ECEEF2]">
            {icon}
          </span>
          <h2 className="truncate text-sm font-semibold text-[#ECEEF2]">{title}</h2>
        </div>
        {meta ? <div className="shrink-0 text-xs text-[#949BA8]">{meta}</div> : null}
      </header>
      <div className="flex-1 p-4">{children}</div>
    </section>
  );
}

function GhostRow({ entry }: { entry: GhostLibraryEntry }) {
  return (
    <li className="flex items-center justify-between gap-3 px-3 py-2">
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-xs text-[#ECEEF2]">{entry.name || '未命名条目'}</span>
          <span className="shrink-0 font-mono text-[11px] text-[#949BA8] tabular-nums">
            {entry.mod_id === null ? '无 mod_id' : entry.mod_id}
          </span>
        </div>
        {entry.folder ? (
          <p className="truncate font-mono text-[10px] text-[#949BA8]/70">{entry.folder}</p>
        ) : null}
      </div>
      <span className="shrink-0 rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[11px] text-[#949BA8]">
        {entry.status || '未知状态'}
      </span>
    </li>
  );
}

interface KpiCardProps {
  label: string;
  icon: ReactNode;
  tone: 'emerald' | 'amber' | 'rose' | 'terracotta';
  main: ReactNode;
  sub: string;
  progress?: number;
  footer: string;
  footerTone?: 'emerald' | 'amber' | 'rose' | 'muted';
  onClick?: () => void;
}

const KPI_ICON_TONES: Record<string, string> = {
  emerald: 'border-[#3FB984]/30 bg-[#3FB984]/10 text-[#3FB984]',
  amber: 'border-[#E5A93B]/30 bg-[#E5A93B]/10 text-[#E5A93B]',
  rose: 'border-[#E05A5A]/30 bg-[#E05A5A]/10 text-[#E05A5A]',
  terracotta: 'border-[#E86F51]/30 bg-[#E86F51]/10 text-[#E86F51]',
};

const FOOTER_TONES: Record<string, string> = {
  emerald: 'text-[#3FB984]',
  amber: 'text-[#E5A93B]',
  rose: 'text-[#E05A5A]',
  muted: 'text-[#949BA8]',
};

function KpiCard({
  label,
  icon,
  tone,
  main,
  sub,
  progress,
  footer,
  footerTone = 'muted',
  onClick,
}: KpiCardProps) {
  const clickable = Boolean(onClick);
  return (
    <div
      role={clickable ? 'button' : undefined}
      tabIndex={clickable ? 0 : undefined}
      onClick={onClick}
      onKeyDown={(event) => {
        if (!clickable) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onClick?.();
        }
      }}
      className={`${CARD} group flex flex-col gap-3 p-4 text-left transition ${
        clickable
          ? 'cursor-pointer hover:border-white/20 hover:bg-[#1C1F25] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E86F51]/40'
          : ''
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="text-xs font-medium leading-5 text-[#949BA8]">{label}</span>
        <span
          className={`flex size-7 shrink-0 items-center justify-center rounded-lg border ${KPI_ICON_TONES[tone]}`}
        >
          {icon}
        </span>
      </div>
      <div className="space-y-1">
        <p className="text-2xl font-semibold leading-8 text-[#ECEEF2] tabular-nums">{main}</p>
        <p className="truncate text-xs text-[#949BA8]">{sub}</p>
      </div>
      {progress !== undefined ? (
        <ProgressBar value={progress} tone={tone} />
      ) : (
        <div className="h-1.5" />
      )}
      <div className="flex items-center justify-between gap-2">
        <p className={`truncate text-[11px] ${FOOTER_TONES[footerTone]}`}>{footer}</p>
        {clickable ? (
          <ExternalLink className="size-3.5 shrink-0 text-[#949BA8] transition group-hover:text-[#ECEEF2]" />
        ) : null}
      </div>
    </div>
  );
}

function PathRow({ label, path, exists }: { label: string; path: string; exists: boolean }) {
  return (
    <li className="flex items-center justify-between gap-3 px-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-[#ECEEF2]">{label}</p>
        <p className="truncate font-mono text-[11px] text-[#949BA8]" title={path}>
          {path || '未配置'}
        </p>
      </div>
      <span
        className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${
          exists
            ? 'border-[#3FB984]/30 bg-[#3FB984]/10 text-[#3FB984]'
            : 'border-[#E05A5A]/30 bg-[#E05A5A]/10 text-[#E05A5A]'
        }`}
      >
        {exists ? '已就绪' : '未找到'}
      </span>
    </li>
  );
}

function PathsCard({
  paths,
  health,
}: {
  paths: PathsStatus;
  health: HealthSummary;
}) {
  const pathRows = [
    { label: 'inZOI 文档目录', path: paths.inzoi_docs, exists: paths.docs_exists },
    { label: '88849 CF Core 目录', path: paths.cfcore_dir, exists: paths.cfcore_exists },
    { label: 'Paks ~mods 目录', path: paths.paks_mods_dir, exists: paths.paks_exists },
    { label: 'Vault 目录', path: paths.vault_dir, exists: Boolean(paths.vault_dir) },
  ];
  return (
    <>
      <p className="mb-2 text-[11px] font-medium text-[#949BA8]">本地路径</p>
      <ul className={`${ELEVATED} divide-y divide-white/5 overflow-hidden`}>
        {pathRows.map((row) => (
          <PathRow key={row.label} {...row} />
        ))}
        <li className="flex items-center justify-between gap-3 px-3 py-2">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-[#ECEEF2]">CurseForge API Key</p>
            <p className="truncate font-mono text-[11px] text-[#949BA8]">
              {health.cf_api_key_configured ? '已配置，可拉取远程元数据' : '未配置，仅使用本地缓存'}
            </p>
          </div>
          <span
            className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${
              health.cf_api_key_configured
                ? 'border-[#3FB984]/30 bg-[#3FB984]/10 text-[#3FB984]'
                : 'border-[#E5A93B]/30 bg-[#E5A93B]/10 text-[#E5A93B]'
            }`}
          >
            {health.cf_api_key_configured ? '已配置' : '未配置'}
          </span>
        </li>
      </ul>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <div className={`${ELEVATED} px-3 py-2`}>
          <p className="text-[11px] text-[#949BA8]">游戏版本</p>
          <p
            className="truncate font-mono text-sm font-semibold text-[#ECEEF2] tabular-nums"
            title={health.game_version || '未检测到'}
          >
            {health.game_version || '未检测到'}
          </p>
        </div>
        <div className={`${ELEVATED} px-3 py-2`}>
          <p className="text-[11px] text-[#949BA8]">零引用孤儿</p>
          <p
            className={`text-lg font-semibold tabular-nums ${
              health.orphan_vault_count > 0 ? 'text-[#E5A93B]' : 'text-[#3FB984]'
            }`}
          >
            {health.orphan_vault_count}
          </p>
        </div>
        <div className={`${ELEVATED} px-3 py-2`}>
          <p className="text-[11px] text-[#949BA8]">缺失贴图</p>
          <p
            className={`text-lg font-semibold tabular-nums ${
              health.missing_textures_count > 0 ? 'text-[#E05A5A]' : 'text-[#3FB984]'
            }`}
          >
            {health.missing_textures_count}
          </p>
        </div>
        <div className={`${ELEVATED} px-3 py-2`}>
          <p className="text-[11px] text-[#949BA8]">缺失 3D 打印件</p>
          <p
            className={`text-lg font-semibold tabular-nums ${
              health.missing_3d_count > 0 ? 'text-[#E05A5A]' : 'text-[#3FB984]'
            }`}
          >
            {health.missing_3d_count}
          </p>
        </div>
      </div>
    </>
  );
}

function HealthyState({ text }: { text: string }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-[#3FB984]/20 bg-[#3FB984]/5 px-3 py-2.5 text-xs text-[#3FB984]">
      <ShieldCheck className="size-4 shrink-0" />
      <span>{text}</span>
    </div>
  );
}

export default function OverviewPage({
  snapshot,
  busyAction,
  onRestoreVault,
  onRescueManaged,
  onBackupModstate,
  onSyncCurseForge,
  onOpenSettings,
  onNavigate,
}: OverviewPageProps) {
  const { health, paths } = snapshot;
  const busy = busyAction !== null;

  const run = (fn: () => Promise<void>) => {
    void fn().catch(() => undefined);
  };

  const vaultPercent = ratio(health.vault_deployed, health.vault_total);
  const savePercent = ratio(health.main_save_installed_mods, health.main_save_total_mods);
  const presetPercent = ratio(health.complete_presets, health.total_presets);

  const quickActions = [
    {
      key: 'restore',
      label: '一键自愈恢复 Vault',
      icon: <ArchiveRestore className="size-4" />,
      onClick: () => run(onRestoreVault),
      highlight: health.vault_drift_count > 0,
    },
    {
      key: 'rescue',
      label: '抢救 Mods\\88849',
      icon: <ShieldAlert className="size-4" />,
      onClick: () => run(onRescueManaged),
      highlight: health.managed_at_risk_count > 0,
    },
    {
      key: 'backup',
      label: '备份 modstate.json',
      icon: <HardDrive className="size-4" />,
      onClick: () => run(onBackupModstate),
      highlight: false,
    },
    {
      key: 'sync-curseforge',
      label: '同步 CurseForge 元数据',
      icon: <RefreshCw className="size-4" />,
      onClick: () => run(onSyncCurseForge),
      highlight: health.missing_cf_mods > 0,
    },
    {
      key: 'settings',
      label: '路径与 API 设置',
      icon: <Wrench className="size-4" />,
      onClick: onOpenSettings,
      highlight: false,
    },
  ];

  return (
    <div className="space-y-4">
      {!paths.docs_exists ? (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-[#E5A93B]/30 bg-[#E5A93B]/10 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-[#E5A93B]" />
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-[#E5A93B]">未检测到 inZOI 文档目录</p>
              <p className="text-xs text-[#ECEEF2]/70">
                存档与 Mod 的扫描结果可能不完整，请先在设置中确认本地路径。
              </p>
            </div>
          </div>
          <button type="button" onClick={onOpenSettings} className={PRIMARY_BTN}>
            <Wrench className="size-3.5" />
            打开设置
          </button>
        </div>
      ) : null}

      {health.vault_drift_count > 0 ? (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-[#E5A93B]/40 bg-[#E5A93B]/10 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-[#E5A93B]" />
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-[#E5A93B]">
                <span className="tabular-nums">{health.vault_drift_count}</span> 个 Vault 条目偏离
                部署状态
              </p>
              <p className="text-xs text-[#ECEEF2]/70">
                Vault 中已有完整备份，可一键重新部署到游戏目录，防止 Mod 被清空。
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => run(onRestoreVault)}
            disabled={busy}
            className={PRIMARY_BTN}
          >
            {busyAction === 'restore' ? <Spinner /> : <ArchiveRestore className="size-3.5" />}
            一键自愈恢复
          </button>
        </div>
      ) : null}

      {health.managed_at_risk_count > 0 ? (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-[#E05A5A]/40 bg-[#E05A5A]/10 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-[#E05A5A]" />
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-[#E05A5A]">
                <span className="tabular-nums">{health.managed_at_risk_count}</span> 个 Mod 仅存在于
                Mods\88849，尚未纳入 Vault
              </p>
              <p className="text-xs text-[#ECEEF2]/70">
                CurseForge 更新时可能覆盖清空该目录，建议立即抢救并备份到 Vault。
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => run(onRescueManaged)}
            disabled={busy}
            className={PRIMARY_BTN}
          >
            {busyAction === 'rescue' ? <Spinner /> : <ShieldAlert className="size-3.5" />}
            抢救 88849 到 Vault
          </button>
        </div>
      ) : null}

      {health.compat_warning_count > 0 ? (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-[#E5A93B]/40 bg-[#E5A93B]/10 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-[#E5A93B]" />
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-[#E5A93B]">
                检测到 <span className="tabular-nums">{health.compat_warning_count}</span> 个 Mod
                存在版本兼容性告警
              </p>
              <p className="text-xs text-[#ECEEF2]/70">
                当前游戏版本 {health.game_version || '未知'}
                ，请检查这些 Mod 的兼容性，或切换到排障专用的配置集后再进游戏。
              </p>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <button type="button" onClick={() => onNavigate('vault')} className={ALERT_BTN}>
              <ArchiveRestore className="size-3.5" />
              查看 Vault
            </button>
            <button type="button" onClick={() => onNavigate('profiles')} className={ALERT_BTN}>
              <Wrench className="size-3.5" />
              切换配置集
            </button>
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Vault 防清空保护"
          icon={<ShieldCheck className="size-4" />}
          tone="emerald"
          main={
            <>
              {health.vault_deployed}
              <span className="mx-1 text-base font-normal text-[#949BA8]">/</span>
              {health.vault_total}
            </>
          }
          sub={`已部署 ${health.vault_deployed} 项`}
          progress={vaultPercent}
          footer={
            health.vault_drift_count > 0
              ? `${health.vault_drift_count} 项待自愈（${vaultPercent}%）`
              : `全部已落位（${vaultPercent}%）`
          }
          footerTone={health.vault_drift_count > 0 ? 'amber' : 'emerald'}
        />
        <KpiCard
          label="主存档完整度"
          icon={<FolderCheck className="size-4" />}
          tone="terracotta"
          main={
            <>
              {health.main_save_installed_mods}
              <span className="mx-1 text-base font-normal text-[#949BA8]">/</span>
              {health.main_save_total_mods}
            </>
          }
          sub={`存档 ${health.main_save_id ?? '未指定'}`}
          progress={savePercent}
          footer={`${savePercent}% 已就绪 · 查看存档详情`}
          footerTone={savePercent === 100 ? 'emerald' : 'amber'}
          onClick={() => onNavigate('saves')}
        />
        <KpiCard
          label="缺失 CurseForge Mod"
          icon={<ShieldAlert className="size-4" />}
          tone={health.missing_cf_mods > 0 ? 'rose' : 'emerald'}
          main={
            <>
              {health.missing_cf_mods}
              <span className="mx-1 text-base font-normal text-[#949BA8]">/</span>
              {health.total_unique_cf_mods}
            </>
          }
          sub={`共 ${health.total_unique_cf_mods} 个唯一 CF Mod`}
          footer={
            health.missing_cf_mods > 0
              ? `${health.missing_cf_mods} 个待补齐 · 查看缺失清单`
              : '全部 Mod 已就绪'
          }
          footerTone={health.missing_cf_mods > 0 ? 'rose' : 'emerald'}
          onClick={() => onNavigate('missing')}
        />
        <KpiCard
          label="Canvas 预设状态"
          icon={<ArchiveRestore className="size-4" />}
          tone="amber"
          main={
            <>
              {health.complete_presets}
              <span className="mx-1 text-base font-normal text-[#949BA8]">/</span>
              {health.total_presets}
            </>
          }
          sub={`已完整 ${health.complete_presets} 个 · 暂缓 ${health.deferred_presets} 个`}
          progress={presetPercent}
          footer={`${health.deferred_presets} 暂缓 · 浏览 Canvas 图库`}
          footerTone={health.deferred_presets > 0 ? 'amber' : 'emerald'}
          onClick={() => onNavigate('gallery')}
        />
      </div>

      <section className={`${CARD} p-3`}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-1 text-xs font-medium text-[#949BA8]">快捷操作</span>
          {quickActions.map((action) => {
            const settingsAction = action.key === 'settings';
            const isBusy = busy && !settingsAction;
            return (
              <button
                key={action.key}
                type="button"
                onClick={action.onClick}
                disabled={isBusy}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${
                  action.highlight && !isBusy
                    ? 'border-[#E86F51]/50 bg-[#E86F51]/10 text-[#E86F51] hover:bg-[#E86F51]/15'
                    : 'border-white/10 bg-[#20232A] text-[#ECEEF2] hover:border-white/20 hover:bg-[#262A32]'
                }`}
              >
                {busyAction === action.key ? <Spinner /> : action.icon}
                {action.label}
              </button>
            );
          })}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SectionCard
          title="library.json 幽灵条目与 .temp 残骸"
          icon={<ArchiveRestore className="size-3.5" />}
          meta={
            <span className="tabular-nums">
              {health.ghost_library_entries.length} 幽灵 · {health.temp_remnants.length} 残骸
            </span>
          }
        >
          <div className="space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-[#ECEEF2]">幽灵条目</p>
                <span className="text-[11px] text-[#949BA8] tabular-nums">
                  {health.ghost_library_entries.length} 条
                </span>
              </div>
              {health.ghost_library_entries.length === 0 ? (
                <HealthyState text="library.json 无幽灵条目" />
              ) : (
                <ul
                  className={`${ELEVATED} max-h-56 divide-y divide-white/5 overflow-y-auto`}
                >
                  {health.ghost_library_entries.map((entry, index) => (
                    <GhostRow key={`${entry.mod_id ?? 'nil'}-${entry.folder}-${index}`} entry={entry} />
                  ))}
                </ul>
              )}
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-[#ECEEF2]">.temp 残骸</p>
                <span className="text-[11px] text-[#949BA8] tabular-nums">
                  {health.temp_remnants.length} 个
                </span>
              </div>
              {health.temp_remnants.length === 0 ? (
                <HealthyState text="无 .temp 残留文件" />
              ) : (
                <ul
                  className={`${ELEVATED} max-h-40 divide-y divide-white/5 overflow-y-auto`}
                >
                  {health.temp_remnants.map((remnant) => (
                    <li
                      key={remnant}
                      className="truncate px-3 py-2 font-mono text-[11px] text-[#E5A93B]"
                      title={remnant}
                    >
                      {remnant}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </SectionCard>

        <SectionCard
          title="本地目录检测状态"
          icon={<HardDrive className="size-3.5" />}
          meta={
            <span className="tabular-nums">
              {[
                paths.docs_exists,
                paths.cfcore_exists,
                paths.paks_exists,
                Boolean(paths.vault_dir),
              ].filter(Boolean).length}
              /4 就绪
            </span>
          }
        >
          <PathsCard paths={paths} health={health} />
        </SectionCard>
      </div>

      <p className="text-right text-[11px] text-[#949BA8] tabular-nums">
        扫描时间 {new Date(snapshot.scanned_at).toLocaleString('zh-CN')}
      </p>
    </div>
  );
}
