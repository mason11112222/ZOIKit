import { AlertTriangle, CheckCircle2, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react';
import type { CompatStatus, ModPresence, PresetHealth } from '../types';

export function PresenceBadge({
  presence,
  kind,
}: {
  presence: ModPresence;
  kind?: 'mod_dir' | 'pak';
}) {
  if (kind === 'pak' && presence !== 'missing') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-zinc-200 text-zinc-800 text-[11px] font-medium whitespace-nowrap shrink-0">
        独立 .pak 模组
      </span>
    );
  }
  switch (presence) {
    case 'vault_deployed':
      return (
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-zinc-100 text-zinc-700 text-[11px] font-medium whitespace-nowrap shrink-0">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
          已备份 · 防清空部署
        </span>
      );
    case 'vault_only':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200/80 text-amber-700 text-[11px] font-medium whitespace-nowrap shrink-0">
          已备份 · 待修复
        </span>
      );
    case 'unmanaged_only':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-100 text-zinc-600 text-[11px] font-medium whitespace-nowrap shrink-0">
          未备份（独立目录）
        </span>
      );
    case 'managed_at_risk':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 text-rose-600 text-[11px] font-medium whitespace-nowrap shrink-0">
          游戏官方模组目录
        </span>
      );
    case 'missing':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 text-rose-600 text-[11px] font-medium whitespace-nowrap shrink-0">
          缺失
        </span>
      );
  }
}

export function CompatBadge({
  status,
  validatedGameVersion,
  validationError,
  kind,
}: {
  status: CompatStatus;
  validatedGameVersion?: string;
  validationError?: string;
  kind?: 'mod_dir' | 'pak';
}) {
  if (kind === 'pak') {
    return <span className="text-[12px] text-zinc-500 whitespace-nowrap shrink-0">独立 .pak 模组</span>;
  }
  switch (status) {
    case 'ok': {
      const shortVer = validatedGameVersion ? validatedGameVersion.split('.')[0] : '';
      return (
        <span
          className="inline-flex items-center gap-1.5 text-[12px] text-emerald-700 tabular-nums whitespace-nowrap shrink-0"
          title={validatedGameVersion ? `已验证游戏版本：${validatedGameVersion}` : '已验证兼容'}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
          <span>{shortVer ? `已验证 ${shortVer}` : '已验证'}</span>
        </span>
      );
    }
    case 'game_mismatch':
      return (
        <span
          className="inline-flex items-center gap-1 text-[12px] text-amber-700 whitespace-nowrap shrink-0"
          title={validatedGameVersion ? `校验版本：${validatedGameVersion}` : '游戏版本较旧'}
        >
          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
          <span>版本较旧</span>
        </span>
      );
    case 'validation_error':
      return (
        <span
          className="inline-flex items-center gap-1 text-[12px] text-rose-600 whitespace-nowrap shrink-0"
          title={validationError || '游戏校验警告'}
        >
          <AlertTriangle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
          <span>校验警告</span>
        </span>
      );
    default:
      return <span className="text-[12px] text-zinc-400 whitespace-nowrap shrink-0">—</span>;
  }
}

export function PresetHealthBadge({
  health,
  missingModsCount,
  hasActiveDuplicate,
  canPromote,
}: {
  health: PresetHealth;
  missingModsCount?: number;
  hasActiveDuplicate?: boolean;
  canPromote?: boolean;
}) {
  switch (health) {
    case 'complete':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/60 text-[11px] font-medium whitespace-nowrap shrink-0">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
          完整
        </span>
      );
    case 'deferred':
      if (hasActiveDuplicate || canPromote) {
        return (
          <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${hasActiveDuplicate
            ? 'bg-zinc-100 text-zinc-700 border-zinc-200'
            : 'bg-emerald-50 text-emerald-700 border-emerald-200/60'}`}>
            {hasActiveDuplicate ? '重复副本' : '前置已齐 · 待生效'}
          </span>
        );
      }
      return (
        <span
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200/80 text-[11px] font-medium whitespace-nowrap shrink-0"
          title="因缺少前置模组，游戏暂未加载此预设"
        >
          <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
          缺前置待补
        </span>
      );
    case 'missing_mods':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 text-rose-600 border border-rose-200/70 text-[11px] font-medium whitespace-nowrap shrink-0">
          <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
          {missingModsCount ? `缺 ${missingModsCount} 个模组` : '缺失模组'}
        </span>
      );
    case 'missing_assets':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200/80 text-[11px] font-medium whitespace-nowrap shrink-0">
          <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
          缺贴图/3D
        </span>
      );
  }
}

export function HealthIcon({ ok }: { ok: boolean }) {
  return ok ? (
    <ShieldCheck className="w-5 h-5 text-emerald-600" />
  ) : (
    <ShieldAlert className="w-5 h-5 text-amber-600" />
  );
}

export function ToastIcon({ tone }: { tone: 'info' | 'success' | 'error' }) {
  if (tone === 'success') return <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />;
  if (tone === 'error') return <XCircle className="w-4 h-4 text-rose-400 shrink-0" />;
  return <AlertTriangle className="w-4 h-4 text-zinc-300 shrink-0" />;
}
