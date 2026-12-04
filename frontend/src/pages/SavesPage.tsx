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
  onRescueOfficialDir: () => Promise<void>;
  onRestoreVault: () => Promise<void>;
  onNavigate: (tab: NavTab) => void;
}

export function SavesPage({
  snapshot,
  busyAction,
  onBatchUpdateStates,
  onSaveAsProfile,
  onRescueOfficialDir,
  onRestoreVault,
  onNavigate,
}: SavesPageProps) {
  const defaultSaveId =
    snapshot.saves.find((s) => s.is_main)?.save_id ?? snapshot.saves[0]?.save_id ?? '';
  const [selectedSaveId, setSelectedSaveId] = useState(defaultSaveId);
  const [filter, setFilter] = useState<SaveFilter>('all');
  const [search, setSearch] = useState('');

  const activeSave = useMemo(
    () =>
      snapshot.saves.find((s) => s.save_id === selectedSaveId) ??
      snapshot.saves.find((s) => s.is_main) ??
      snapshot.saves[0] ??
      null,
    [snapshot.saves, selectedSaveId],
  );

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
        未在游戏文档目录检测到存档 ModInfo.json 记录，请在「设置」中确认 inZOI 文档目录。
      </div>
    );
  }

  return (
    <div className="px-8 py-6">
      <div className="max-w-[1160px] mx-auto flex flex-col gap-5">
        {/* 1. 存档选择与完整度三段式概览卡 */}
        <section className="bg-white border border-zinc-200/90 rounded-xl p-5 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          {/* 左段：存档选择器与快捷胶囊 */}
          <div className="lg:col-span-5 flex flex-col gap-2.5 lg:pr-4 lg:border-r border-zinc-100">
            <select
              aria-label="选择游戏存档"
              value={activeSave.save_id}
              onChange={(e) => setSelectedSaveId(e.target.value)}
              className="w-full h-8 px-3 rounded-xl bg-white border border-zinc-200/90 text-[13px] font-medium text-zinc-900 focus:outline-none focus:border-zinc-900 cursor-pointer"
            >
              {snapshot.saves.map((s) => (
                <option key={s.save_id} value={s.save_id}>
                  {s.is_main ? '主存档 · ' : s.is_autosave ? '自动存档 · ' : '存档 · '}
                  {s.save_id} ({s.installed_count}/{s.mod_count})
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1.5 flex-wrap">
              {snapshot.saves.slice(0, 5).map((s) => {
                const active = s.save_id === activeSave.save_id;
                const shortLabel = s.is_main
                  ? '主存档'
                  : s.save_id.includes('_AutoSave_')
                    ? `_AutoSave_${s.save_id.split('_AutoSave_')[1]}`
                    : s.save_id;
                return (
                  <button
                    key={s.save_id}
                    type="button"
                    onClick={() => setSelectedSaveId(s.save_id)}
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium transition-colors ${
                      active
                        ? 'bg-zinc-900 text-white'
                        : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200/70 hover:text-zinc-900'
                    }`}
                  >
                    {shortLabel}
                  </button>
                );
              })}
            </div>

            <div className="font-mono text-[11px] text-zinc-400 truncate">
              ModSave/{activeSave.save_id}/ModInfo.json
            </div>
          </div>

          {/* 中段：完整度与 4px 进度条 */}
          <div className="lg:col-span-4 flex flex-col gap-2 lg:px-2">
            <div className="flex items-baseline justify-between">
              <div className="flex items-baseline gap-2">
                <span className="text-[20px] font-semibold text-zinc-900 tabular-nums">
                  {activeSave.installed_count} / {activeSave.mod_count}
                </span>
                <span className="text-[12px] font-medium text-zinc-500 tabular-nums">
                  ({stats.percent}%)
                </span>
              </div>
              <span className="text-[11px] text-zinc-400">模组完整度</span>
            </div>
            <div className="w-full h-1 rounded-full bg-zinc-100 overflow-hidden">
              <div
                className="h-full bg-zinc-900 rounded-full transition-all duration-300"
                style={{ width: `${Math.min(100, stats.percent)}%` }}
              />
            </div>
            <div className="flex items-center gap-1.5 text-[12px] text-zinc-500 tabular-nums flex-wrap">
              <span className="text-emerald-700 font-medium">{stats.ready} 已就绪</span>
              <span className="text-zinc-300">·</span>
              <span className="text-rose-600 font-medium">{stats.missing} 缺失</span>
              <span className="text-zinc-300">·</span>
              <span className="text-amber-700 font-medium">{stats.official} 官方目录未备份</span>
            </div>
          </div>

          {/* 右段：动作按钮 */}
          <div className="lg:col-span-3 flex flex-col items-stretch justify-center gap-2">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleMatchEnableSave()}
              className="w-full h-8 px-4 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white text-[12px] font-medium transition-colors disabled:opacity-50"
            >
              一键按此存档匹配启用
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void onSaveAsProfile(activeSave)}
              className="w-full h-8 px-4 rounded-full bg-white border border-zinc-200/90 text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900 text-[12px] font-medium transition-colors disabled:opacity-50"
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
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-zinc-200/90 bg-[#FAFAFA] text-[11px] text-zinc-400 font-medium">
                <th className="py-2.5 pl-4 pr-3">模组名称与项目标识</th>
                <th className="py-2.5 px-3">存档记录版本</th>
                <th className="py-2.5 px-3">落盘状态</th>
                <th className="py-2.5 px-3">版本兼容性</th>
                <th className="py-2.5 pl-3 pr-4 text-right">快捷启停 / 补齐操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 text-[13px]">
              {filteredMods.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-[13px] text-zinc-400">
                    当前筛选条件下无存档模组记录。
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
                    <td className="py-3 px-3 text-zinc-500 tabular-nums font-mono text-[12px]">
                      {entry.version || '—'}
                    </td>
                    <td className="py-3 px-3">
                      {entry.presence === 'missing' ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded bg-rose-50 text-rose-600 text-[11px] font-medium">
                          缺失
                        </span>
                      ) : entry.presence === 'managed_at_risk' ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded bg-rose-50 text-rose-600 text-[11px] font-medium">
                          游戏官方模组目录
                        </span>
                      ) : entry.presence === 'vault_only' ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded bg-amber-50 text-amber-700 text-[11px] font-medium">
                          安全库待修复
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-[12px] text-zinc-800">
                          <span className="w-2 h-2 rounded-full bg-emerald-500" />
                          <span>
                            {entry.presence === 'vault_deployed' ? '安全库已就绪' : '未备份（独立目录）'}
                          </span>
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3">
                      <CompatBadge
                        status={entry.compat_status}
                        validatedGameVersion={entry.validated_game_version}
                        validationError={entry.validation_error}
                      />
                    </td>
                    <td className="py-3 pl-3 pr-4 text-right">
                      {entry.presence === 'missing' ? (
                        <button
                          type="button"
                          onClick={() => onNavigate('missing')}
                          className="h-7 px-3 rounded-full bg-white border border-zinc-200/90 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900 transition-colors"
                        >
                          前往补齐
                        </button>
                      ) : entry.presence === 'vault_only' ? (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void onRestoreVault()}
                          className="h-7 px-3 rounded-full bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-medium transition-colors"
                        >
                          立即修复
                        </button>
                      ) : (
                        <div className="inline-flex items-center justify-end gap-3">
                          {entry.presence === 'managed_at_risk' && (
                            <button
                              type="button"
                              disabled={busyAction !== null}
                              onClick={() => void onRescueOfficialDir()}
                              className="text-[11px] font-medium text-zinc-900 underline underline-offset-2 hover:text-zinc-600"
                            >
                              抢救备份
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
        </section>
      </div>
    </div>
  );
}
