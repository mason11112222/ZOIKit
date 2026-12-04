import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  CheckCircle2,
  DatabaseBackup,
  FileJson,
  FileStack,
  GitCompareArrows,
  History,
  Layers,
  Loader2,
  PackageOpen,
  Play,
  RefreshCw,
  Save,
  ShieldOff,
  Trash2,
} from 'lucide-react';
import type {
  BackupRecord,
  ModProfileRecord,
  ProfileCreateMode,
  ProfileCreateRequest,
  ScanSnapshot,
} from '../types';

interface ProfilesPageProps {
  snapshot: ScanSnapshot;
  profiles: ModProfileRecord[];
  backups: BackupRecord[];
  busyAction: string | null;
  onCreateProfile: (req: ProfileCreateRequest) => Promise<void>;
  onCaptureProfile: (profileId: string) => Promise<void>;
  onApplyProfile: (profileId: string) => Promise<void>;
  onDeleteProfile: (profileId: string) => Promise<void>;
  onBackupModstate: () => Promise<void>;
  onRefreshProfiles: () => Promise<void>;
}

const CARD = 'rounded-xl border border-white/10 bg-[#181A1F]';
const INPUT_CLASS =
  'h-9 w-full rounded-lg border border-white/10 bg-[#20232A] px-3 text-sm text-[#ECEEF2] outline-none transition placeholder:text-[#949BA8]/70 focus:border-[#E86F51]/60 focus:ring-2 focus:ring-[#E86F51]/20 disabled:cursor-not-allowed disabled:opacity-50';
const PRIMARY_BTN =
  'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[#E86F51] px-3 text-xs font-medium text-white transition hover:bg-[#D85E40] disabled:cursor-not-allowed disabled:opacity-50';
const SECONDARY_BTN =
  'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-white/10 bg-[#20232A] px-3 text-xs font-medium text-[#ECEEF2] transition hover:border-white/20 hover:bg-[#262A32] disabled:cursor-not-allowed disabled:opacity-50';

const MODE_OPTIONS: { value: ProfileCreateMode; label: string; hint: string; icon: ReactNode }[] = [
  {
    value: 'current',
    label: '从当前状态保存',
    hint: '记录当前 modstate.json 全部启停与加载顺序',
    icon: <GitCompareArrows className="size-3.5" />,
  },
  {
    value: 'main_save',
    label: '仅主存档 Mod',
    hint: '仅启用主存档引用 Mod，其余全部停用',
    icon: <Layers className="size-3.5" />,
  },
  {
    value: 'vanilla',
    label: '纯净排查',
    hint: '所有 Mod 设为停用，用于排查闪退冲突',
    icon: <ShieldOff className="size-3.5" />,
  },
];

function errorText(error: unknown): string {
  return error instanceof Error && error.message.length > 0 ? error.message : '操作失败，请重试';
}

function formatTime(iso: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('zh-CN', { hour12: false });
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

function Spinner() {
  return <RefreshCw className="size-3.5 shrink-0 animate-spin" />;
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

function CountBadge({ value }: { value: number }) {
  return (
    <span className="rounded-full bg-white/[0.06] px-1.5 py-px text-[10px] font-semibold text-[#949BA8] tabular-nums">
      {value}
    </span>
  );
}

function StatCell({ label, value, title }: { label: string; value: ReactNode; title?: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[10px] text-[#949BA8]">{label}</p>
      <p className="truncate text-[11px] text-[#ECEEF2] tabular-nums" title={title}>
        {value}
      </p>
    </div>
  );
}

interface ProfileCardProps {
  profile: ModProfileRecord;
  busyAction: string | null;
  onCapture: (profileId: string) => Promise<void>;
  onApply: (profileId: string) => Promise<void>;
  onDelete: (profileId: string) => Promise<void>;
  onError: (message: string) => void;
  onReview: (message: string) => void;
}

function ProfileCard({
  profile,
  busyAction,
  onCapture,
  onApply,
  onDelete,
  onError,
  onReview,
}: ProfileCardProps) {
  const [confirming, setConfirming] = useState(false);
  const applyKey = `profile-apply:${profile.profile_id}`;
  const captureKey = `profile-capture:${profile.profile_id}`;
  const deleteKey = `profile-delete:${profile.profile_id}`;
  const applying = busyAction === applyKey;
  const capturing = busyAction === captureKey;
  const deleting = busyAction === deleteKey;
  const globalBusy = busyAction !== null;
  const disabled = globalBusy || applying || capturing || deleting;
  const percent =
    profile.total_mods > 0
      ? Math.max(0, Math.min(100, Math.round((profile.enabled_mods / profile.total_mods) * 100)))
      : 0;

  useEffect(() => {
    if (!confirming) return;
    const timer = window.setTimeout(() => setConfirming(false), 5000);
    return () => window.clearTimeout(timer);
  }, [confirming]);

  useEffect(() => {
    if (deleting) setConfirming(false);
  }, [deleting]);

  const handleApply = () => {
    if (disabled) return;
    void onApply(profile.profile_id)
      .then(() => onReview(`已应用配置集：${profile.name}`))
      .catch((cause: unknown) => onError(`应用 ${profile.name} 失败：${errorText(cause)}`));
  };

  const handleCapture = () => {
    if (disabled) return;
    void onCapture(profile.profile_id)
      .then(() => onReview(`已用当前 modstate.json 覆盖 ${profile.name}`))
      .catch((cause: unknown) => onError(`覆盖更新 ${profile.name} 失败：${errorText(cause)}`));
  };

  const handleDelete = () => {
    if (disabled) return;
    setConfirming(false);
    void onDelete(profile.profile_id)
      .then(() => onReview(`已删除配置集：${profile.name}`))
      .catch((cause: unknown) => onError(`删除 ${profile.name} 失败：${errorText(cause)}`));
  };

  return (
    <article
      className={`flex flex-col gap-3 rounded-lg border p-3 transition ${
        profile.is_active
          ? 'border-[#3FB984]/30 bg-[#3FB984]/[0.04]'
          : 'border-white/10 bg-[#20232A] hover:border-white/20'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="truncate text-sm font-semibold text-[#ECEEF2]" title={profile.name}>
              {profile.name}
            </h3>
            {profile.is_active ? (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#3FB984]/30 bg-[#3FB984]/10 px-2 py-0.5 text-[10px] font-medium text-[#3FB984]">
                <span className="size-1.5 rounded-full bg-[#3FB984]" />
                当前生效
              </span>
            ) : null}
          </div>
          {profile.description ? (
            <p className="line-clamp-2 text-[11px] leading-4 text-[#949BA8]" title={profile.description}>
              {profile.description}
            </p>
          ) : null}
        </div>
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md border border-white/10 bg-[#111215]/60 text-[#949BA8]">
          <Layers className="size-3.5" />
        </span>
      </div>

      <div className="space-y-2">
        <div className="flex items-end justify-between gap-2 text-[11px]">
          <span className="text-[#949BA8]">启用 Mod</span>
          <span className="font-semibold text-[#ECEEF2] tabular-nums">
            <span className={profile.is_active ? 'text-[#3FB984]' : 'text-[#E86F51]'}>
              {profile.enabled_mods}
            </span>
            <span className="text-[#949BA8]"> / {profile.total_mods}</span>
          </span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
          <div
            className={`h-full rounded-full transition-[width] duration-500 ${
              profile.is_active ? 'bg-[#3FB984]' : 'bg-[#E86F51]'
            }`}
            style={{ width: `${percent}%` }}
          />
        </div>
        <div className="grid grid-cols-3 gap-2 border-t border-white/5 pt-2">
          <StatCell label="启用情况" value={`${profile.enabled_mods} / ${profile.total_mods}`} />
          <StatCell
            label="游戏版本"
            value={profile.game_version || '—'}
            title={profile.game_version || undefined}
          />
          <StatCell label="更新于" value={formatTime(profile.updated_at)} title={formatTime(profile.updated_at)} />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {profile.is_active ? (
          <>
            <button
              type="button"
              onClick={handleApply}
              disabled={disabled}
              title="重新写入 modstate.json"
              className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-[#3FB984]/30 bg-[#3FB984]/10 px-3 text-xs font-medium text-[#3FB984] transition hover:border-[#3FB984]/50 hover:bg-[#3FB984]/15 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {applying ? <Spinner /> : <Play className="size-3.5" />}
              重新应用
            </button>
            <button
              type="button"
              onClick={handleCapture}
              disabled={disabled}
              className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-white/10 bg-[#181A1F] px-3 text-xs font-medium text-[#ECEEF2] transition hover:border-white/20 hover:bg-[#262A32] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {capturing ? <Spinner /> : <Save className="size-3.5" />}
              覆盖更新
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={handleApply} disabled={disabled} className={PRIMARY_BTN}>
              {applying ? <Spinner /> : <Play className="size-3.5" />}
              切换应用
            </button>
            <button type="button" onClick={handleCapture} disabled={disabled} className={SECONDARY_BTN}>
              {capturing ? <Spinner /> : <Save className="size-3.5" />}
              覆盖更新
            </button>
          </>
        )}
        <span className="flex-1" />
        {confirming ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleDelete}
              disabled={disabled}
              className="inline-flex h-8 items-center justify-center gap-1 whitespace-nowrap rounded-lg bg-[#E05A5A] px-3 text-xs font-medium text-white transition hover:bg-[#E05A5A]/85 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {deleting ? <Loader2 className="size-3 animate-spin" /> : <Trash2 className="size-3" />}
              确认删除
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="inline-flex h-8 items-center justify-center rounded-lg border border-white/10 bg-[#181A1F] px-3 text-xs font-medium text-[#949BA8] transition hover:text-[#ECEEF2]"
            >
              取消
            </button>
          </div>
        ) : (
          <button
            type="button"
            aria-label={`删除配置集 ${profile.name}`}
            title="删除配置集"
            onClick={() => setConfirming(true)}
            disabled={disabled}
            className="inline-flex size-8 items-center justify-center rounded-lg border border-white/10 bg-[#181A1F] text-[#949BA8] transition hover:border-[#E05A5A]/40 hover:bg-[#E05A5A]/10 hover:text-[#E05A5A] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Trash2 className="size-3.5" />
          </button>
        )}
      </div>
    </article>
  );
}

export default function ProfilesPage({
  snapshot,
  profiles,
  backups,
  busyAction,
  onCreateProfile,
  onCaptureProfile,
  onApplyProfile,
  onDeleteProfile,
  onBackupModstate,
  onRefreshProfiles,
}: ProfilesPageProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [mode, setMode] = useState<ProfileCreateMode>('current');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const gameVersion = snapshot.health.game_version || '未知';
  const activeProfile = profiles.find((profile) => profile.is_active) ?? null;
  const creating = busyAction === 'profile-create';
  const backingUp = busyAction === 'backup';
  const refreshing = busyAction === 'profiles-refresh';
  const busy = busyAction !== null;

  const sortedProfiles = useMemo(
    () =>
      [...profiles].sort((a, b) => {
        if (a.is_active !== b.is_active) return a.is_active ? -1 : 1;
        return b.updated_at.localeCompare(a.updated_at);
      }),
    [profiles],
  );

  const sortedBackups = useMemo(
    () =>
      [...backups].sort(
        (a, b) => b.created_at.localeCompare(a.created_at) || b.filename.localeCompare(a.filename),
      ),
    [backups],
  );

  const trimmedName = name.trim();
  const canSubmit = trimmedName.length > 0 && !busy;

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const handleSubmit = () => {
    if (!canSubmit) return;
    setError(null);
    setNotice(null);
    const trimmedDescription = description.trim();
    const req: ProfileCreateRequest = {
      name: trimmedName,
      mode,
      ...(trimmedDescription.length > 0 ? { description: trimmedDescription } : {}),
    };
    void onCreateProfile(req)
      .then(() => {
        setName('');
        setDescription('');
        setMode('current');
        setNotice(`已保存配置集：${trimmedName}`);
      })
      .catch((cause: unknown) => setError(`创建配置集失败：${errorText(cause)}`));
  };

  const handleBackup = () => {
    if (busy) return;
    setError(null);
    setNotice(null);
    void onBackupModstate()
      .then(() => setNotice('已创建 modstate.json 备份'))
      .catch((cause: unknown) => setError(`备份 modstate.json 失败：${errorText(cause)}`));
  };

  const handleRefresh = () => {
    if (busy) return;
    setError(null);
    void onRefreshProfiles().catch((cause: unknown) => setError(`刷新失败：${errorText(cause)}`));
  };

  return (
    <div className="space-y-4">
      <section className={`${CARD} grid grid-cols-1 gap-4 p-4 sm:grid-cols-3`}>
        <div className="min-w-0 space-y-1">
          <p className="text-[11px] text-[#949BA8]">当前游戏版本</p>
          <p className="truncate text-lg font-semibold leading-7 text-[#ECEEF2] tabular-nums" title={gameVersion}>
            {gameVersion}
          </p>
          <p className="text-[10px] text-[#949BA8]/80">来自 modstate.json 的 GameVersion</p>
        </div>
        <div className="min-w-0 space-y-1">
          <p className="text-[11px] text-[#949BA8]">当前生效配置集</p>
          <div className="flex min-w-0 items-center gap-1.5">
            {activeProfile ? (
              <>
                <CheckCircle2 className="size-4 shrink-0 text-[#3FB984]" />
                <p className="truncate text-lg font-semibold leading-7 text-[#3FB984]" title={activeProfile.name}>
                  {activeProfile.name}
                </p>
              </>
            ) : (
              <p className="truncate text-lg font-semibold leading-7 text-[#949BA8]">未指定</p>
            )}
          </div>
          <p className="text-[10px] text-[#949BA8]/80">
            {activeProfile
              ? `启用 ${activeProfile.enabled_mods} / ${activeProfile.total_mods} 个 Mod`
              : '应用任一配置集后将自动标记'}
          </p>
        </div>
        <div className="min-w-0 space-y-1">
          <p className="text-[11px] text-[#949BA8]">已保存配置集</p>
          <p className="text-lg font-semibold leading-7 text-[#ECEEF2] tabular-nums">{profiles.length}</p>
          <p className="text-[10px] text-[#949BA8]/80 tabular-nums">modstate.json 备份 {backups.length} 份</p>
        </div>
      </section>

      <SectionCard
        title="新建配置集"
        icon={<FileStack className="size-3.5" />}
        meta={<span>游戏版本 {gameVersion}</span>}
      >
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            handleSubmit();
          }}
        >
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <label className="block space-y-1.5">
              <span className="text-[11px] font-medium text-[#949BA8]">
                配置集名称 <span className="text-[#E86F51]">*</span>
              </span>
              <input
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="主存档配置 / 拍照配置 / 纯净排查"
                maxLength={60}
                disabled={creating}
                autoComplete="off"
                className={INPUT_CLASS}
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-[11px] font-medium text-[#949BA8]">说明（可选）</span>
              <input
                type="text"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="记录用途，例如：拍照专用，含全部外观 Mod"
                maxLength={160}
                disabled={creating}
                autoComplete="off"
                className={INPUT_CLASS}
              />
            </label>
          </div>

          <div className="space-y-1.5">
            <p className="text-[11px] font-medium text-[#949BA8]">保存方式</p>
            <div role="radiogroup" aria-label="配置集保存方式" className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {MODE_OPTIONS.map((option) => {
                const selected = mode === option.value;
                return (
                  <label
                    key={option.value}
                    className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition ${
                      selected
                        ? 'border-[#E86F51]/50 bg-[#E86F51]/10'
                        : 'border-white/10 bg-[#20232A] hover:border-white/20'
                    }`}
                  >
                    <input
                      type="radio"
                      name="profile-create-mode"
                      value={option.value}
                      checked={selected}
                      disabled={creating}
                      onChange={() => setMode(option.value)}
                      className="peer sr-only"
                    />
                    <span
                      aria-hidden="true"
                      className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border transition ${
                        selected ? 'border-[#E86F51]' : 'border-white/25'
                      }`}
                    >
                      <span
                        className={`size-2 rounded-full transition ${selected ? 'bg-[#E86F51]' : 'bg-transparent'}`}
                      />
                    </span>
                    <span className="min-w-0 space-y-0.5">
                      <span
                        className={`flex items-center gap-1.5 text-xs font-medium ${
                          selected ? 'text-[#E86F51]' : 'text-[#ECEEF2]'
                        }`}
                      >
                        {option.icon}
                        {option.label}
                      </span>
                      <span className="block text-[10px] leading-4 text-[#949BA8]">{option.hint}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[10px] text-[#949BA8]/80">
              保存时会读取当前 <span className="font-mono">modstate.json</span>，不会立即改动游戏状态
            </p>
            <button
              type="submit"
              disabled={!canSubmit}
              className={`${PRIMARY_BTN} h-9 px-4`}
            >
              {creating ? <Spinner /> : <Save className="size-3.5" />}
              {creating ? '保存中…' : '保存配置集'}
            </button>
          </div>
        </form>
      </SectionCard>

      {error ? (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl border border-[#E05A5A]/30 bg-[#E05A5A]/10 px-4 py-2.5 text-xs text-[#E05A5A]"
        >
          <span className="break-all">{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="shrink-0 font-medium underline underline-offset-2 transition hover:opacity-80"
          >
            关闭
          </button>
        </div>
      ) : null}
      {notice ? (
        <div
          role="status"
          className="flex items-start justify-between gap-3 rounded-xl border border-[#3FB984]/30 bg-[#3FB984]/10 px-4 py-2.5 text-xs text-[#3FB984]"
        >
          <span className="break-all">{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="shrink-0 font-medium underline underline-offset-2 transition hover:opacity-80"
          >
            关闭
          </button>
        </div>
      ) : null}

      <SectionCard
        title="已保存的配置集"
        icon={<Layers className="size-3.5" />}
        meta={<CountBadge value={profiles.length} />}
      >
        {profiles.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
            <span className="flex size-12 items-center justify-center rounded-full border border-white/10 bg-[#20232A] text-[#949BA8]">
              <PackageOpen className="size-6" />
            </span>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-[#ECEEF2]">还没有保存任何配置集</p>
              <p className="text-xs text-[#949BA8]">
                在上方填写名称并选择保存方式，把当前 Mod 启停与加载顺序固定下来，之后可一键切换
              </p>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
            {sortedProfiles.map((profile) => (
              <ProfileCard
                key={profile.profile_id}
                profile={profile}
                busyAction={busyAction}
                onCapture={onCaptureProfile}
                onApply={onApplyProfile}
                onDelete={onDeleteProfile}
                onError={(message) => setError(message)}
                onReview={(message) => {
                  setError(null);
                  setNotice(message);
                }}
              />
            ))}
          </div>
        )}
      </SectionCard>

      <SectionCard
        title="modstate.json 自动备份记录"
        icon={<DatabaseBackup className="size-3.5" />}
        meta={
          <div className="flex items-center gap-1.5">
            <span className="tabular-nums">{backups.length} 份</span>
            <button
              type="button"
              onClick={handleBackup}
              disabled={busy}
              className="inline-flex h-7 items-center justify-center gap-1 rounded-md border border-[#E86F51]/50 bg-[#E86F51]/10 px-2 text-[11px] font-medium text-[#E86F51] transition hover:bg-[#E86F51]/15 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {backingUp ? <Loader2 className="size-3 animate-spin" /> : <Save className="size-3" />}
              立即备份
            </button>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={busy}
              className="inline-flex h-7 items-center justify-center gap-1 rounded-md border border-white/10 bg-[#20232A] px-2 text-[11px] font-medium text-[#949BA8] transition hover:border-white/20 hover:text-[#ECEEF2] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <RefreshCw className={`size-3 ${refreshing ? 'animate-spin' : ''}`} />
              刷新列表
            </button>
          </div>
        }
      >
        {sortedBackups.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-8 text-center">
            <History className="size-6 text-[#949BA8]" />
            <p className="text-sm text-[#ECEEF2]">暂无自动备份记录</p>
            <p className="text-xs text-[#949BA8]">
              应用配置集或自愈恢复前会自动备份 modstate.json，也可点击「立即备份」手动创建
            </p>
          </div>
        ) : (
          <ul className="max-h-80 divide-y divide-white/5 overflow-y-auto rounded-lg border border-white/10 bg-[#20232A]">
            {sortedBackups.map((backup) => (
              <li key={backup.path || backup.filename} className="flex items-center gap-3 px-3 py-2">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-md border border-white/10 bg-[#111215]/60 text-[#949BA8]">
                  <FileJson className="size-3.5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-mono text-[11px] text-[#ECEEF2]" title={backup.path}>
                    {backup.filename}
                  </p>
                  <p className="text-[10px] text-[#949BA8]/80 tabular-nums">{formatTime(backup.created_at)}</p>
                </div>
                <span className="shrink-0 rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-[#949BA8] tabular-nums">
                  {formatSize(backup.size_bytes)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </div>
  );
}
