import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ToggleSwitch } from '../components/ConfirmDialog';
import { CompatBadge } from '../components/StatusBadge';
import type { ModStateBatchItem, NavTab, SaveRecord, ScanSnapshot } from '../types';

type SaveFilter = 'all' | 'missing' | 'ready' | 'official';

interface SavesPageProps {
  snapshot: ScanSnapshot;
  busyAction: string | null;
  onBatchUpdateStates: (items: ModStateBatchItem[], message?: string) => Promise<void>;
  onSaveAsProfile: (save: SaveRecord) => Promise<void>;
  onSetMainSave?: (saveId: string) => Promise<void>;
  onRescueOfficialDir: () => Promise<void>;
  onRestoreVault: () => Promise<void>;
  onNavigate: (tab: NavTab) => void;
}

interface SaveGroup {
  groupId: string;
  saves: SaveRecord[];
  hasMain: boolean;
  latestModified: string;
}

/** 存档组标识：优先使用后端 SaveGames 权威分组名，其次从自动存档 ID 推导。 */
function resolveGroupId(save: SaveRecord): string {
  return save.save_group_id || save.save_id.replace(/_AutoSave_\d+$/i, '') || save.save_id;
}

/** 组内槽位短标签：主档 / AutoSave N。 */
function slotLabel(save: SaveRecord): string {
  const match = /_AutoSave_(\d+)$/i.exec(save.save_id);
  if (match) return `AutoSave ${match[1]}`;
  return '主档';
}

/** 组内默认选中的档位：优先主档，其次首个非自动存档，最后首个档位。 */
function pickGroupSave(group: SaveGroup): SaveRecord | undefined {
  return group.saves.find((s) => s.is_main) ?? group.saves.find((s) => !s.is_autosave) ?? group.saves[0];
}

function formatModified(value?: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', { hour12: false });
}

export function SavesPage({
  snapshot,
  busyAction,
  onBatchUpdateStates,
  onSaveAsProfile,
  onSetMainSave,
  onRescueOfficialDir,
  onRestoreVault,
  onNavigate,
}: SavesPageProps) {
  const saveGroups = useMemo<SaveGroup[]>(() => {
    const groups = new Map<string, SaveRecord[]>();
    for (const save of snapshot.saves) {
      const groupId = resolveGroupId(save);
      const bucket = groups.get(groupId);
      if (bucket) bucket.push(save);
      else groups.set(groupId, [save]);
    }
    const list: SaveGroup[] = Array.from(groups, ([groupId, saves]) => {
      const sorted = [...saves].sort((a, b) => {
        if (a.is_autosave !== b.is_autosave) return a.is_autosave ? 1 : -1;
        return a.save_id.localeCompare(b.save_id);
      });
      return {
        groupId,
        saves: sorted,
        hasMain: sorted.some((s) => s.is_main),
        latestModified: sorted.reduce(
          (latest, s) => (s.last_modified && s.last_modified > latest ? s.last_modified : latest),
          '',
        ),
      };
    });
    list.sort((a, b) => {
      if (a.hasMain !== b.hasMain) return a.hasMain ? -1 : 1;
      return b.groupId.localeCompare(a.groupId);
    });
    return list;
  }, [snapshot.saves]);

  const mainSave = snapshot.saves.find((s) => s.is_main);
  const initialGroupId = mainSave ? resolveGroupId(mainSave) : (saveGroups[0]?.groupId ?? '');
  const [selectedGroupId, setSelectedGroupId] = useState(initialGroupId);
  const [selectedSaveId, setSelectedSaveId] = useState(mainSave?.save_id ?? '');
  const [filter, setFilter] = useState<SaveFilter>('all');
  const [search, setSearch] = useState('');

  const activeGroup =
    saveGroups.find((g) => g.groupId === selectedGroupId) ?? saveGroups[0] ?? null;
  const activeGroupId = activeGroup?.groupId ?? '';

  const activeSave = useMemo(() => {
    const byId = snapshot.saves.find((s) => s.save_id === selectedSaveId);
    if (byId && (!activeGroup || resolveGroupId(byId) === activeGroup.groupId)) return byId;
    const fallback = activeGroup ? pickGroupSave(activeGroup) : undefined;
    return fallback ?? mainSave ?? snapshot.saves[0] ?? null;
  }, [snapshot.saves, selectedSaveId, activeGroup, mainSave]);

  const handleSelectGroup = (groupId: string) => {
    setSelectedGroupId(groupId);
    const group = saveGroups.find((g) => g.groupId === groupId);
    const next = group ? pickGroupSave(group) : undefined;
    setSelectedSaveId(next?.save_id ?? '');
    setFilter('all');
  };

  const isVanilla = (activeSave?.mod_count ?? 0) === 0;

  const stats = useMemo(() => {
    if (!activeSave) {
      return { total: 0, ready: 0, missing: 0, official: 0, percent: 100 };
    }
    let ready = 0;
    let missing = 0;
    let official = 0;
    for (const m of activeSave.mods) {
      if (m.presence === 'missing') missing++;
      else if (m.presence === 'managed_at_risk') official++;
      else if (m.presence === 'vault_deployed' || m.presence === 'unmanaged_only') ready++;
    }
    const percent =
      activeSave.mod_count > 0
        ? Math.round((activeSave.installed_count / activeSave.mod_count) * 1000) / 10
        : 100;
    return { total: activeSave.mod_count, ready, missing, official, percent };
  }, [activeSave]);

  const filteredMods = useMemo(() => {
    if (!activeSave) return [];
    const q = search.trim().toLowerCase();
    return activeSave.mods.filter((m) => {
      if (filter === 'missing' && m.presence !== 'missing') return false;
      if (
        filter === 'ready' &&
        m.presence !== 'vault_deployed' &&
        m.presence !== 'unmanaged_only'
      ) {
        return false;
      }
      if (filter === 'official' && m.presence !== 'managed_at_risk') return false;
      if (!q) return true;
      return (
        m.friendly_name.toLowerCase().includes(q) ||
        m.project_name.toLowerCase().includes(q) ||
        String(m.ugc_id ?? '').includes(q)
      );
    });
  }, [activeSave, filter, search]);

  const handleSetMainSave = async () => {
    if (!activeSave || !onSetMainSave) return;
    try {
      await onSetMainSave(activeSave.save_id);
    } catch {
      // 失败提示由上层统一通知，这里仅避免未处理的 Promise 拒绝
    }
  };

  const handleMatchEnableSave = async () => {
    if (!activeSave) return;
    const needed = new Set(activeSave.mods.map((m) => m.project_name.toLowerCase()));
    const allProjects = new Set<string>();
    for (const mod of snapshot.mods) {
      if (mod.project_name && mod.presence !== 'missing') {
        allProjects.add(mod.project_name);
      }
    }
    for (const m of activeSave.mods) {
      if (m.project_name && m.presence !== 'missing') {
        allProjects.add(m.project_name);
      }
    }
    const patches: ModStateBatchItem[] = Array.from(allProjects).map((projectName) => ({
      project_name: projectName,
      enabled: needed.has(projectName.toLowerCase()),
    }));
    if (patches.length === 0) return;
    await onBatchUpdateStates(
      patches,
      `已按存档「${activeSave.save_id}」匹配启停状态（启用 ${
        patches.filter((p) => p.enabled).length
      } 项）`,
    );
  };

  if (!activeSave) {
    return (
      <div className="px-8 py-12 text-center text-[13px] text-zinc-400">
        未在游戏文档目录检测到存档（SaveGames / ModSave）记录，请在「设置」中确认 inZOI 文档目录。
      </div>
    );
  }

  const activePath = activeSave.has_modinfo === false
    ? `SaveGames/${activeGroupId}/${activeSave.save_id}.usvx（纯净无 ModInfo）`
    : `ModSave/${activeGroupId}/${activeSave.save_id}/ModInfo.json`;
  const activeModified = formatModified(activeSave.last_modified);
  const showSetMain = !activeSave.is_main && Boolean(onSetMainSave);

  return (
    <div className="px-8 py-6">
      <div className="max-w-[1160px] mx-auto flex flex-col gap-5">
        {/* 1. 存档选择与完整度三段式概览卡 */}
        <section className="bg-white border border-zinc-200/90 rounded-xl p-5 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          {/* 左段：存档组选择器与组内槽位胶囊 */}
          <div className="lg:col-span-5 flex flex-col gap-2.5 min-w-0 lg:pr-4 lg:border-r border-zinc-100">
            {/* Row 1 — 存档组切换（SaveGames） */}
            <div className="flex items-center justify-between gap-2 min-w-0">
              <span className="text-[11px] font-medium text-zinc-400 whitespace-nowrap">
                存档组（SaveGames · 共 {saveGroups.length} 组）
              </span>
              {showSetMain && onSetMainSave && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleSetMainSave()}
                  className="h-6 px-2.5 rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-[11px] font-medium whitespace-nowrap transition-colors disabled:opacity-50 shrink-0"
                >
                  设为主存档
                </button>
              )}
            </div>
            <select
              aria-label="选择存档组"
              value={activeGroupId}
              onChange={(e) => handleSelectGroup(e.target.value)}
              className="w-full h-8 px-3 rounded-xl bg-white border border-zinc-200/90 text-[13px] font-medium text-zinc-900 focus:outline-none focus:border-zinc-900 cursor-pointer"
            >
              {saveGroups.map((g) => (
                <option key={g.groupId} value={g.groupId}>
                  {`${g.groupId}${g.hasMain ? '（主存档组）' : ''} · ${g.saves.length} 个档位`}
                </option>
              ))}
            </select>
            {activeGroup && activeGroup.latestModified && (
              <div className="text-[11px] text-zinc-400 whitespace-nowrap truncate">
                最近保存：{formatModified(activeGroup.latestModified)}
              </div>
            )}

            {/* Row 2 — 组内存档槽切换 */}
            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
              {(activeGroup?.saves ?? []).map((s) => {
                const active = s.save_id === activeSave.save_id;
                const meta =
                  s.mod_count === 0
                    ? { label: '纯净', tone: 'text-zinc-400' }
                    : s.installed_count >= s.mod_count
                      ? { label: `(${s.installed_count}/${s.mod_count})`, tone: 'text-emerald-700' }
                      : s.installed_count === 0
                        ? { label: `(${s.installed_count}/${s.mod_count})`, tone: 'text-rose-600' }
                        : { label: `(${s.installed_count}/${s.mod_count})`, tone: 'text-amber-700' };
                return (
                  <button
                    key={s.save_id}
                    type="button"
                    onClick={() => {
                      setSelectedSaveId(s.save_id);
                      setFilter('all');
                    }}
                    title={s.save_id}
                    className={`inline-flex items-center gap-1 h-6 px-2.5 rounded-full text-[11px] font-medium whitespace-nowrap transition-colors tabular-nums ${
                      active
                        ? 'bg-zinc-900 text-white'
                        : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200/70 hover:text-zinc-900'
                    }`}
                  >
                    <span>{slotLabel(s)}</span>
                    <span className={active ? 'text-zinc-300' : meta.tone}>{meta.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Row 3 — 路径与时间戳 */}
            <div className="font-mono text-[11px] text-zinc-400 truncate min-w-0" title={activePath}>
              {activePath}
              {activeModified && <span className="text-zinc-300">{` · ${activeModified}`}</span>}
            </div>
          </div>

          {/* 中段：完整度与 4px 进度条 */}
          <div className="lg:col-span-4 flex flex-col gap-2 lg:px-2">
            <div className="flex items-baseline justify-between">
              <div className="flex items-baseline gap-2">
                <span className="text-[20px] font-semibold text-zinc-900 tabular-nums">
                  {isVanilla ? '0 / 0' : `${activeSave.installed_count} / ${activeSave.mod_count}`}
                </span>
                <span className="text-[12px] font-medium text-zinc-500 tabular-nums whitespace-nowrap">
                  {isVanilla ? '(纯净存档)' : `(${stats.percent}%)`}
                </span>
              </div>
              <span className="text-[11px] text-zinc-400 whitespace-nowrap">模组完整度</span>
            </div>
            <div className="w-full h-1 rounded-full bg-zinc-100 overflow-hidden">
              <div
                className="h-full bg-zinc-900 rounded-full transition-all duration-300"
                style={{ width: `${Math.min(100, stats.percent)}%` }}
              />
            </div>
            {isVanilla ? (
              <div className="text-[12px] text-zinc-500 whitespace-nowrap">
                未记录外部模组依赖 · 可直接纯净进入游戏
              </div>
            ) : (
              <div className="flex items-center gap-1.5 text-[12px] text-zinc-500 tabular-nums flex-wrap">
                <span className="text-emerald-700 font-medium whitespace-nowrap">{stats.ready} 已就绪</span>
                <span className="text-zinc-300">·</span>
                <span className="text-rose-600 font-medium whitespace-nowrap">{stats.missing} 缺失</span>
                <span className="text-zinc-300">·</span>
                <span className="text-amber-700 font-medium whitespace-nowrap">
                  {stats.official} 官方目录未备份
                </span>
              </div>
            )}
          </div>

          {/* 右段：动作按钮 */}
          <div className="lg:col-span-3 flex flex-row lg:flex-col items-center lg:items-stretch justify-center gap-2 flex-wrap">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleMatchEnableSave()}
              className="h-8 px-4 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white text-[12px] font-medium transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 lg:w-full"
            >
              一键按此存档匹配启用
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void onSaveAsProfile(activeSave)}
              className="h-8 px-4 rounded-full bg-white border border-zinc-200/90 text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900 text-[12px] font-medium transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 lg:w-full"
            >
              另存为新配置集
            </button>
          </div>
        </section>

        {/* 2. 筛选胶囊与搜索栏 */}
        <section className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2 flex-wrap">
            {(
              [
                ['all', `全部 ${stats.total}`],
                ['missing', `缺失 ${stats.missing}`],
                ['ready', `已就绪 ${stats.ready}`],
                ['official', `官方目录 ${stats.official}`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={`h-7 px-3 rounded-full text-[12px] font-medium transition-colors tabular-nums ${
                  filter === id
                    ? 'bg-zinc-900 text-white'
                    : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200/70 hover:text-zinc-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative w-64">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="筛选存档内模组..."
              className="w-full h-8 pl-8 pr-3 rounded-xl bg-white border border-zinc-200/90 text-[12px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 transition-colors"
            />
          </div>
        </section>

        {/* 3. 存档依赖数据表 */}
        <section className="bg-white border border-zinc-200/90 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left border-collapse">
              <thead>
                <tr className="border-b border-zinc-200/90 bg-[#FAFAFA] text-[11px] text-zinc-400 font-medium">
                  <th className="py-2.5 pl-4 pr-3 whitespace-nowrap">模组名称与项目标识</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">存档记录版本</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">落盘状态</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">版本兼容性</th>
                  <th className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">
                    快捷启停 / 补齐操作
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 text-[13px]">
                {filteredMods.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-12 px-4 text-center text-[13px] text-zinc-400">
                      {isVanilla
                        ? '该存档未记录外部模组依赖，可直接纯净进入游戏。'
                        : '当前筛选条件下无存档模组记录。'}
                    </td>
                  </tr>
                ) : (
                  filteredMods.map((entry) => (
                    <tr
                      key={`${entry.key}-${entry.project_name}`}
                      className="hover:bg-[#FAFAFA]/80 transition-colors"
                    >
                      <td className="py-3 pl-4 pr-3">
                        <div className="font-medium text-zinc-900">{entry.friendly_name}</div>
                        <div className="text-[11px] text-zinc-400 font-mono mt-0.5">
                          {entry.project_name}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className="block max-w-[180px] truncate text-zinc-500 tabular-nums font-mono text-[12px] whitespace-nowrap"
                          title={entry.version || undefined}
                        >
                          {entry.version || '—'}
                        </span>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        {entry.presence === 'missing' ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded bg-rose-50 text-rose-600 text-[11px] font-medium whitespace-nowrap shrink-0">
                            缺失
                          </span>
                        ) : entry.presence === 'managed_at_risk' ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded bg-rose-50 text-rose-600 text-[11px] font-medium whitespace-nowrap shrink-0">
                            游戏官方模组目录
                          </span>
                        ) : entry.presence === 'vault_only' ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded bg-amber-50 text-amber-700 text-[11px] font-medium whitespace-nowrap shrink-0">
                            安全库待修复
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-[12px] text-zinc-800 whitespace-nowrap shrink-0">
                            <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                            <span>
                              {entry.presence === 'vault_deployed'
                                ? '安全库已就绪'
                                : '未备份（独立目录）'}
                            </span>
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <CompatBadge
                          status={entry.compat_status}
                          validatedGameVersion={entry.validated_game_version}
                          validationError={entry.validation_error}
                        />
                      </td>
                      <td className="py-3 pl-3 pr-4 text-right whitespace-nowrap">
                        {entry.presence === 'missing' ? (
                          <button
                            type="button"
                            onClick={() => onNavigate('missing')}
                            className="h-7 px-3 rounded-full bg-white border border-zinc-200/90 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900 transition-colors whitespace-nowrap shrink-0"
                          >
                            前往补齐
                          </button>
                        ) : entry.presence === 'vault_only' ? (
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => void onRestoreVault()}
                            className="h-7 px-3 rounded-full bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-medium transition-colors whitespace-nowrap shrink-0"
                          >
                            立即修复
                          </button>
                        ) : (
                          <div className="inline-flex items-center justify-end gap-3 flex-nowrap whitespace-nowrap">
                            {entry.presence === 'managed_at_risk' && (
                              <button
                                type="button"
                                disabled={busyAction !== null}
                                onClick={() => void onRescueOfficialDir()}
                                className="text-[11px] font-medium text-zinc-900 underline underline-offset-2 hover:text-zinc-600 whitespace-nowrap shrink-0"
                              >
                                迁移备份
                              </button>
                            )}
                            <ToggleSwitch
                              checked={entry.enabled}
                              disabled={busyAction !== null}
                              onChange={(next) =>
                                void onBatchUpdateStates(
                                  [{ project_name: entry.project_name, enabled: next }],
                                  `${next ? '已启用' : '已停用'} ${entry.friendly_name}`,
                                )
                              }
                              ariaLabel={`切换 ${entry.friendly_name}`}
                            />
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
