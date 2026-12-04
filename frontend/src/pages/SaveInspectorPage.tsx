import { useEffect, useMemo, useState } from 'react';
import { ArchiveRestore, ExternalLink, FolderCheck, RefreshCw, Search, ShieldAlert, X } from 'lucide-react';
import { CompatStatusBadge, ModPresenceBadge } from '../components/StatusBadge';
import type { SaveModEntry, SaveRecord, ScanSnapshot } from '../types';

type PresenceFilter = 'all' | 'missing' | 'ready' | 'risk';

interface SaveInspectorPageProps {
  snapshot: ScanSnapshot;
  onToggleMod: (projectName: string, enabled: boolean) => Promise<void>;
  onNavigateMissing: () => void;
}

const CARD = 'rounded-xl border border-white/10 bg-[#181A1F]';
const INPUT_CLASS =
  'h-9 w-full rounded-lg border border-white/10 bg-[#20232A] pl-9 pr-9 text-sm text-[#ECEEF2] outline-none transition placeholder:text-[#949BA8]/70 focus:border-[#E86F51]/60 focus:ring-2 focus:ring-[#E86F51]/20';

const PRESENCE_FILTERS: { value: PresenceFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'missing', label: '缺失' },
  { value: 'ready', label: '已就绪' },
  { value: 'risk', label: '高危' },
];

function ratio(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((part / total) * 100)));
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : '操作失败，请重试';
}

function isReady(mod: SaveModEntry): boolean {
  return mod.presence === 'vault_deployed' || mod.presence === 'unmanaged_only';
}

function isPresent(mod: SaveModEntry): boolean {
  return mod.presence !== 'missing';
}

function matchesPresence(mod: SaveModEntry, filter: PresenceFilter): boolean {
  switch (filter) {
    case 'missing':
      return mod.presence === 'missing';
    case 'ready':
      return isReady(mod);
    case 'risk':
      return mod.presence === 'managed_at_risk' || mod.presence === 'vault_only';
    case 'all':
      return true;
  }
}

function matchesQuery(mod: SaveModEntry, query: string): boolean {
  if (query.length === 0) return true;
  const needle = query.toLowerCase();
  return (
    mod.friendly_name.toLowerCase().includes(needle) ||
    mod.project_name.toLowerCase().includes(needle) ||
    (mod.ugc_id !== null && String(mod.ugc_id).includes(needle))
  );
}

function saveLabel(save: SaveRecord): string {
  const tags = [save.is_main ? '主存档' : null, save.is_autosave ? '自动存档' : null].filter(
    (tag): tag is string => tag !== null,
  );
  return tags.length > 0 ? `${save.save_id} · ${tags.join(' · ')}` : save.save_id;
}

function defaultSaveId(saves: SaveRecord[]): string | null {
  const main = saves.find((save) => save.is_main);
  if (main) return main.save_id;
  return saves.length > 0 ? saves[0].save_id : null;
}

function ToggleSwitch({
  checked,
  disabled,
  busy,
  label,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  busy: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={disabled ? 'Mod 未落盘，无法启停' : label}
      disabled={disabled || busy}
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

export default function SaveInspectorPage({
  snapshot,
  onToggleMod,
  onNavigateMissing,
}: SaveInspectorPageProps) {
  const { saves } = snapshot;
  const [selectedId, setSelectedId] = useState<string | null>(() => defaultSaveId(saves));
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<PresenceFilter>('all');
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [togglingKey, setTogglingKey] = useState<string | null>(null);

  useEffect(() => {
    const valid = selectedId !== null && saves.some((save) => save.save_id === selectedId);
    if (valid) return;
    const next = defaultSaveId(saves);
    if (next === selectedId) return;
    setSelectedId(next);
  }, [saves, selectedId]);

  const selected = useMemo(
    () => saves.find((save) => save.save_id === selectedId) ?? null,
    [saves, selectedId],
  );

  const mods = selected?.mods ?? [];

  const filtered = useMemo(
    () => mods.filter((mod) => matchesPresence(mod, filter) && matchesQuery(mod, query.trim())),
    [mods, filter, query],
  );

  const counts = useMemo(
    () => ({
      all: mods.length,
      missing: mods.filter((mod) => mod.presence === 'missing').length,
      ready: mods.filter(isReady).length,
      risk: mods.filter(
        (mod) => mod.presence === 'managed_at_risk' || mod.presence === 'vault_only',
      ).length,
    }),
    [mods],
  );

  const installed = selected?.installed_count ?? 0;
  const missing = selected?.missing_count ?? 0;
  const total = selected?.mod_count ?? mods.length;
  const completeness = ratio(installed, total);

  const handleToggle = async (mod: SaveModEntry, next: boolean) => {
    if (pending[mod.key] || togglingKey !== null) return;
    setError(null);
    setTogglingKey(mod.key);
    setPending((current) => ({ ...current, [mod.key]: true }));
    try {
      await onToggleMod(mod.project_name, next);
    } catch (cause) {
      setError(`启停 ${mod.friendly_name} 失败：${errorText(cause)}`);
    } finally {
      setPending((current) => {
        const nextPending = { ...current };
        delete nextPending[mod.key];
        return nextPending;
      });
      setTogglingKey(null);
    }
  };

  if (saves.length === 0 || !selected) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className={`${CARD} flex max-w-md flex-col items-center gap-3 px-8 py-10 text-center`}>
          <span className="flex size-12 items-center justify-center rounded-full border border-white/10 bg-[#20232A] text-[#949BA8]">
            <FolderCheck className="size-6" />
          </span>
          <h2 className="text-sm font-semibold text-[#ECEEF2]">未检测到存档</h2>
          <p className="text-xs leading-5 text-[#949BA8]">
            请确认 inZOI 文档目录路径正确，并至少生成一次游戏存档后重新扫描。
          </p>
        </div>
      </div>
    );
  }

  const percentTone =
    completeness === 100 ? 'bg-[#3FB984]' : completeness >= 60 ? 'bg-[#E5A93B]' : 'bg-[#E05A5A]';

  return (
    <div className="space-y-4">
      <section className={`${CARD} p-4`}>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div className="space-y-1.5">
            <label
              htmlFor="save-selector"
              className="block text-xs font-medium text-[#949BA8]"
            >
              选择存档
            </label>
            <select
              id="save-selector"
              value={selected.save_id}
              onChange={(event) => {
                setSelectedId(event.target.value);
                setError(null);
              }}
              className="h-9 w-full min-w-64 rounded-lg border border-white/10 bg-[#20232A] px-3 text-sm text-[#ECEEF2] outline-none transition focus:border-[#E86F51]/60 focus:ring-2 focus:ring-[#E86F51]/20 lg:w-96"
            >
              {saves.map((save) => (
                <option key={save.save_id} value={save.save_id}>
                  {saveLabel(save)}（{save.mod_count} 个 Mod）
                </option>
              ))}
            </select>
          </div>
          <dl className="grid grid-cols-3 gap-3 sm:gap-6">
            {[
              { label: '总 Mod 数', value: total, tone: 'text-[#ECEEF2]' },
              { label: '已安装', value: installed, tone: 'text-[#3FB984]' },
              { label: '缺失', value: missing, tone: missing > 0 ? 'text-[#E05A5A]' : 'text-[#949BA8]' },
            ].map((item) => (
              <div key={item.label}>
                <dt className="text-[11px] text-[#949BA8]">{item.label}</dt>
                <dd className={`text-xl font-semibold tabular-nums ${item.tone}`}>{item.value}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="mt-3 space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[#949BA8]">存档完整度</span>
            <span className="font-medium text-[#ECEEF2] tabular-nums">{completeness}%</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className={`h-full rounded-full transition-[width] duration-500 ${percentTone}`}
              style={{ width: `${completeness}%` }}
            />
          </div>
        </div>
      </section>

      {error ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-lg border border-[#E05A5A]/30 bg-[#E05A5A]/10 px-3 py-2 text-xs text-[#E05A5A]"
        >
          <span className="break-all">{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="shrink-0 rounded p-0.5 transition hover:bg-[#E05A5A]/15"
            aria-label="关闭提示"
          >
            <X className="size-3.5" />
          </button>
        </div>
      ) : null}

      <section className={`${CARD} overflow-hidden`}>
        <div className="flex flex-col gap-3 border-b border-white/10 p-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#949BA8]" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索名称、Project 或 UGC ID"
              aria-label="搜索 Mod"
              className={INPUT_CLASS}
            />
            {query.length > 0 ? (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-[#949BA8] transition hover:text-[#ECEEF2]"
                aria-label="清空搜索"
              >
                <X className="size-3.5" />
              </button>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="存在状态筛选">
            {PRESENCE_FILTERS.map((item) => {
              const active = filter === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(item.value)}
                  className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition ${
                    active
                      ? 'border-[#E86F51]/60 bg-[#E86F51]/10 text-[#E86F51]'
                      : 'border-white/10 bg-[#20232A] text-[#949BA8] hover:border-white/20 hover:text-[#ECEEF2]'
                  }`}
                >
                  {item.label}
                  <span className="tabular-nums opacity-70">{counts[item.value]}</span>
                </button>
              );
            })}
          </div>
        </div>

        {mods.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-14 text-center">
            <ArchiveRestore className="size-6 text-[#949BA8]" />
            <p className="text-sm text-[#ECEEF2]">此存档未引用任何 Mod</p>
            <p className="text-xs text-[#949BA8]">可切换到其他存档查看依赖清单</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-14 text-center">
            <Search className="size-6 text-[#949BA8]" />
            <p className="text-sm text-[#ECEEF2]">没有匹配的 Mod</p>
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setFilter('all');
              }}
              className="text-xs text-[#E86F51] transition hover:text-[#D85E40]"
            >
              清除筛选条件
            </button>
          </div>
        ) : (
          <div className="max-h-[calc(100dvh-22rem)] min-h-64 overflow-auto">
            <table className="w-full min-w-[740px] border-collapse text-left text-sm">
              <thead className="sticky top-0 z-10 bg-[#20232A] text-[11px] font-medium text-[#949BA8]">
                <tr>
                  <th scope="col" className="px-4 py-2.5">Mod 名称</th>
                  <th scope="col" className="px-4 py-2.5">UGC ID</th>
                  <th scope="col" className="px-4 py-2.5">版本</th>
                  <th scope="col" className="px-4 py-2.5">状态</th>
                  <th scope="col" className="px-4 py-2.5">
                    LoadOrder
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right">
                    启用
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {filtered.map((mod) => {
                  const present = isPresent(mod);
                  const busyToggle = Boolean(pending[mod.key]);
                  return (
                    <tr
                      key={mod.key}
                      className={`transition hover:bg-white/[0.03] ${
                        mod.presence === 'missing' ? 'opacity-70' : ''
                      }`}
                    >
                      <td className="max-w-72 px-4 py-2.5">
                        <p className="truncate font-medium text-[#ECEEF2]">
                          {mod.friendly_name || mod.project_name || '未命名 Mod'}
                        </p>
                        <p className="truncate font-mono text-[11px] text-[#949BA8]">
                          {mod.project_name || '—'}
                        </p>
                      </td>
                      <td className="px-4 py-2.5">
                        {mod.ugc_id === null ? (
                          <span className="font-mono text-xs text-[#949BA8]">—</span>
                        ) : mod.cf_url ? (
                          <a
                            href={mod.cf_url}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="inline-flex items-center gap-1 font-mono text-xs text-[#E86F51] tabular-nums transition hover:text-[#D85E40] hover:underline"
                          >
                            {mod.ugc_id}
                            <ExternalLink className="size-3" />
                          </a>
                        ) : (
                          <span className="font-mono text-xs text-[#949BA8] tabular-nums">
                            {mod.ugc_id}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs text-[#949BA8] tabular-nums">
                        {mod.version || '—'}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <ModPresenceBadge presence={mod.presence} />
                          <CompatStatusBadge
                            status={mod.compat_status}
                            validatedGameVersion={mod.validated_game_version}
                            validationError={mod.validation_error}
                          />
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-xs text-[#ECEEF2] tabular-nums">
                        {mod.load_order}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center justify-end gap-2">
                          {busyToggle ? (
                            <RefreshCw className="size-3.5 animate-spin text-[#949BA8]" />
                          ) : null}
                          <ToggleSwitch
                            checked={mod.enabled}
                            disabled={!present}
                            busy={busyToggle || (togglingKey !== null && togglingKey !== mod.key)}
                            label={`${mod.enabled ? '停用' : '启用'} ${mod.friendly_name}`}
                            onChange={(next) => {
                              void handleToggle(mod, next);
                            }}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <footer className="flex flex-col gap-2 border-t border-white/10 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
          <span className="text-[11px] text-[#949BA8] tabular-nums">
            显示 {filtered.length} / {mods.length} 个 Mod
          </span>
          {missing > 0 ? (
            <button
              type="button"
              onClick={onNavigateMissing}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#E05A5A] transition hover:text-[#E05A5A]/80"
            >
              <ShieldAlert className="size-3.5" />
              查看 {missing} 个缺失 Mod 的修复清单
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs text-[#3FB984]">
              <FolderCheck className="size-3.5" />
              全部 Mod 已就绪
            </span>
          )}
        </footer>
      </section>
    </div>
  );
}
