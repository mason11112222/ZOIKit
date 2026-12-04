import type { CompatStatus, ModPresence, PresetHealth } from '../types';

export interface BadgeTone {
  label: string;
  className: string;
  dotClassName: string;
}

const TONE_CLASSES: Record<string, string> = {
  emerald: 'border-[#3FB984]/30 bg-[#3FB984]/10 text-[#3FB984]',
  amber: 'border-[#E5A93B]/30 bg-[#E5A93B]/10 text-[#E5A93B]',
  rose: 'border-[#E05A5A]/30 bg-[#E05A5A]/10 text-[#E05A5A]',
  sky: 'border-[#5AB0E0]/30 bg-[#5AB0E0]/10 text-[#5AB0E0]',
  muted: 'border-white/10 bg-white/[0.04] text-[#949BA8]',
};

const DOT_CLASSES: Record<string, string> = {
  emerald: 'bg-[#3FB984]',
  amber: 'bg-[#E5A93B]',
  rose: 'bg-[#E05A5A]',
  sky: 'bg-[#5AB0E0]',
  muted: 'bg-[#E05A5A]/50',
};

const BASE_CLASS =
  'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4';

const badgeClass = (tone: string): string => TONE_CLASSES[tone] ?? TONE_CLASSES.muted;
const dotClass = (tone: string): string => DOT_CLASSES[tone] ?? DOT_CLASSES.muted;

export function Badge({ label, tone }: { label: string; tone: string }) {
  return (
    <span className={`${BASE_CLASS} ${badgeClass(tone)}`}>
      <span className={`size-1.5 rounded-full ${dotClass(tone)}`} />
      <span>{label}</span>
    </span>
  );
}

const PRESENCE_TONES: Record<ModPresence, string> = {
  vault_deployed: 'emerald',
  vault_only: 'amber',
  unmanaged_only: 'sky',
  managed_at_risk: 'rose',
  missing: 'muted',
};

const PRESENCE_LABELS: Record<ModPresence, string> = {
  vault_deployed: 'Vault 已护',
  vault_only: '待自愈恢复',
  unmanaged_only: '非托管未入库',
  managed_at_risk: '88849 高危',
  missing: '缺失',
};

const PRESENCE_MAP: Record<ModPresence, BadgeTone> = Object.fromEntries(
  (Object.keys(PRESENCE_LABELS) as ModPresence[]).map((presence) => [
    presence,
    { label: PRESENCE_LABELS[presence], className: badgeClass(PRESENCE_TONES[presence]), dotClassName: dotClass(PRESENCE_TONES[presence]) },
  ]),
) as Record<ModPresence, BadgeTone>;

const HEALTH_TONES: Record<PresetHealth, string> = {
  complete: 'emerald',
  deferred: 'amber',
  missing_mods: 'rose',
  missing_assets: 'rose',
};

const HEALTH_LABELS: Record<PresetHealth, string> = {
  complete: '已完整',
  deferred: '暂缓缺件',
  missing_mods: '缺 Mod',
  missing_assets: '缺贴图/3D',
};

const HEALTH_MAP: Record<PresetHealth, BadgeTone> = Object.fromEntries(
  (Object.keys(HEALTH_LABELS) as PresetHealth[]).map((health) => [
    health,
    { label: HEALTH_LABELS[health], className: badgeClass(HEALTH_TONES[health]), dotClassName: dotClass(HEALTH_TONES[health]) },
  ]),
) as Record<PresetHealth, BadgeTone>;

const UNKNOWN_TONE: BadgeTone = {
  label: '未知',
  className: badgeClass('muted'),
  dotClassName: dotClass('muted'),
};

function Tag({ tone }: { tone: BadgeTone }) {
  return (
    <span className={`${BASE_CLASS} ${tone.className}`}>
      <span className={`size-1.5 rounded-full ${tone.dotClassName}`} />
      <span className="tabular-nums">{tone.label}</span>
    </span>
  );
}

export function ModPresenceBadge({ presence }: { presence: ModPresence }) {
  return <Tag tone={PRESENCE_MAP[presence] ?? UNKNOWN_TONE} />;
}

export function PresetHealthBadge({
  health,
  missingCount,
}: {
  health: PresetHealth;
  missingCount?: number;
}) {
  const tone = HEALTH_MAP[health] ?? UNKNOWN_TONE;
  const label = health === 'missing_mods' ? `缺 ${missingCount ?? ''} 个 Mod` : tone.label;
  return <Tag tone={{ ...tone, label }} />;
}

const COMPAT_MAP: Record<Exclude<CompatStatus, 'ok' | 'unknown'>, BadgeTone> = {
  game_mismatch: {
    label: '版本不匹配',
    className: 'border-[#E5A93B]/30 bg-[#E5A93B]/10 text-[#E5A93B]',
    dotClassName: 'bg-[#E5A93B]',
  },
  validation_error: {
    label: '校验异常',
    className: 'border-[#E05A5A]/30 bg-[#E05A5A]/10 text-[#E05A5A]',
    dotClassName: 'bg-[#E05A5A]',
  },
};

export function CompatStatusBadge({
  status,
  validatedGameVersion,
  validationError,
}: {
  status: CompatStatus;
  validatedGameVersion?: string;
  validationError?: string;
}) {
  if (status !== 'game_mismatch' && status !== 'validation_error') return null;
  const tone = COMPAT_MAP[status];
  const title =
    status === 'game_mismatch'
      ? validatedGameVersion
        ? `验证于游戏版本 ${validatedGameVersion}`
        : '与当前游戏版本不一致'
      : validationError || 'modstate.json 报告校验错误';
  return (
    <span className={`${BASE_CLASS} ${tone.className}`} title={title}>
      <span className={`size-1.5 rounded-full ${tone.dotClassName}`} />
      <span>{tone.label}</span>
    </span>
  );
}
