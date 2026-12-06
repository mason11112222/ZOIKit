import {
  AlertTriangle,
  ArchiveRestore,
  FolderOpen,
  GripVertical,
  MoreHorizontal,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { ConfirmDialog, ToggleSwitch } from '../components/ConfirmDialog';
import { CompatBadge } from '../components/StatusBadge';
import type { ModRecord, ModStateBatchItem, ScanSnapshot } from '../types';

const MOD_STATUS = {
  vault_deployed: { label: '已备份', tone: 'bg-zinc-100 text-zinc-700' },
  vault_only: { label: '待修复', tone: 'bg-amber-50 text-amber-700' },
  unmanaged_only: { label: '未备份', tone: 'bg-zinc-100 text-zinc-600' },
  managed_at_risk: { label: '官方目录', tone: 'bg-rose-50 text-rose-600' },
  missing: { label: '缺失', tone: 'bg-rose-50 text-rose-600' },
} satisfies Record<ModRecord['presence'], { label: string; tone: string }>;

type QuickFilter = 'all' | 'enabled' | 'disabled' | 'pak' | 'unbacked' | 'official';

interface LocalModsPageProps {
  snapshot: ScanSnapshot;
  gameRunning: boolean;
  lockWritesWhenRunning: boolean;
  busyAction: string | null;
  onUploadFiles: (files: FileList | File[]) => Promise<void>;
  onBatchUpdateStates: (items: ModStateBatchItem[], message?: string) => Promise<void>;
  onIngestLocalProjects: (projectNames: string[]) => Promise<void>;
  onRescueOfficialDir: () => Promise<void>;
  onDeployVaultItem: (itemId: string) => Promise<void>;
  onDeleteVaultItem: (itemId: string, undeploy: boolean) => Promise<void>;
  onOpenPath: (path: string) => Promise<void>;
}

interface PendingDepAction {
  mode: 'disable' | 'enable';
  target: ModRecord;
  affectedSaves: string[];
  affectedPresetsCount: number;
  dependentMods: ModRecord[];
  disabledDependencies: ModRecord[];
}

export function LocalModsPage({
  snapshot,
  gameRunning,
  lockWritesWhenRunning,
  busyAction,
  onUploadFiles,
  onBatchUpdateStates,
  onIngestLocalProjects,
  onRescueOfficialDir,
  onDeployVaultItem,
  onDeleteVaultItem,
  onOpenPath,
}: LocalModsPageProps) {
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [search, setSearch] = useState('');
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const [pendingDep, setPendingDep] = useState<PendingDepAction | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ModRecord | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const localMods = useMemo(() => {
    return snapshot.mods
      .filter((m) => m.presence !== 'missing')
      .sort((a, b) => {
        const orderA = a.load_order > 0 ? a.load_order : 999999;
        const orderB = b.load_order > 0 ? b.load_order : 999999;
        if (orderA !== orderB) return orderA - orderB;
        return a.name.localeCompare(b.name);
      });
  }, [snapshot.mods]);

  const counts = useMemo(() => {
    let enabled = 0;
    let disabled = 0;
    let pak = 0;
    let unbacked = 0;
    let official = 0;
    for (const m of localMods) {
      if (m.enabled) enabled++;
      else disabled++;
      if (m.kind === 'pak') pak++;
      if (m.presence === 'unmanaged_only') unbacked++;
      if (m.presence === 'managed_at_risk') official++;
    }
    return { all: localMods.length, enabled, disabled, pak, unbacked, official };
  }, [localMods]);

  const filteredMods = useMemo(() => {
    const q = search.trim().toLowerCase();
    return localMods.filter((m) => {
      if (quickFilter === 'enabled' && !m.enabled) return false;
      if (quickFilter === 'disabled' && m.enabled) return false;
      if (quickFilter === 'pak' && m.kind !== 'pak') return false;
      if (quickFilter === 'unbacked' && m.presence !== 'unmanaged_only') return false;
      if (quickFilter === 'official' && m.presence !== 'managed_at_risk') return false;

      if (sourceFilter === 'main_save' && !m.in_main_save) return false;
      if (sourceFilter === 'presets' && m.preset_ref_count === 0) return false;
      if (sourceFilter === 'unreferenced' && (m.save_refs.length > 0 || m.preset_ref_count > 0)) {
        return false;
      }
      if (sourceFilter.startsWith('save:')) {
        const saveId = sourceFilter.slice(5);
        if (!m.save_refs.includes(saveId)) return false;
      }

      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        (m.project_name ?? '').toLowerCase().includes(q) ||
        m.author.toLowerCase().includes(q) ||
        String(m.ugc_id ?? '').includes(q)
      );
    });
  }, [localMods, quickFilter, sourceFilter, search]);

  const visibleKeys = useMemo(() => filteredMods.map((m) => m.key), [filteredMods]);
  const allVisibleSelected =
    visibleKeys.length > 0 && visibleKeys.every((k) => selectedKeys.has(k));

  const selectedMods = useMemo(
    () => localMods.filter((m) => selectedKeys.has(m.key)),
    [localMods, selectedKeys],
  );

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      const next = new Set(selectedKeys);
      for (const k of visibleKeys) next.delete(k);
      setSelectedKeys(next);
    } else {
      const next = new Set(selectedKeys);
      for (const k of visibleKeys) next.add(k);
      setSelectedKeys(next);
    }
  };

  const toggleRow = (key: string) => {
    const next = new Set(selectedKeys);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setSelectedKeys(next);
  };

  const handleInvertSelection = () => {
    const next = new Set(selectedKeys);
    for (const k of visibleKeys) {
      if (next.has(k)) next.delete(k);
      else next.add(k);
    }
    setSelectedKeys(next);
  };

  const handleToggleSingle = async (mod: ModRecord, nextEnabled: boolean) => {
    if (!mod.project_name) return;

    if (!nextEnabled) {
      // 停用前检查反向引用与当前启用 Mod 的子依赖
      const dependentMods =
        mod.ugc_id !== null
          ? localMods.filter(
              (other) =>
                other.key !== mod.key &&
                other.enabled &&
                other.cf_dependencies.includes(mod.ugc_id as number),
            )
          : [];
      if (mod.save_refs.length > 0 || mod.preset_ref_count > 0 || dependentMods.length > 0) {
        setPendingDep({
          mode: 'disable',
          target: mod,
          affectedSaves: mod.save_refs,
          affectedPresetsCount: mod.preset_ref_count,
          dependentMods,
          disabledDependencies: [],
        });
        return;
      }
    } else if (mod.cf_dependencies.length > 0) {
      // 启用前检查已安装但处于停用状态的子依赖
      const disabledDeps = localMods.filter(
        (other) =>
          other.ugc_id !== null &&
          mod.cf_dependencies.includes(other.ugc_id) &&
          !other.enabled &&
          other.project_name,
      );
      if (disabledDeps.length > 0) {
        setPendingDep({
          mode: 'enable',
          target: mod,
          affectedSaves: [],
          affectedPresetsCount: 0,
          dependentMods: [],
          disabledDependencies: disabledDeps,
        });
        return;
      }
    }

    await onBatchUpdateStates(
      [{ project_name: mod.project_name, enabled: nextEnabled }],
      `${nextEnabled ? '已启用' : '已停用'} ${mod.name}`,
    );
  };

  const handleBatchToggle = async (enabled: boolean) => {
    const targets = selectedMods
      .filter((m) => Boolean(m.project_name))
      .map((m) => ({ project_name: m.project_name as string, enabled }));
    if (targets.length === 0) return;
    await onBatchUpdateStates(
      targets,
      `已批量${enabled ? '启用' : '停用'} ${targets.length} 个模组`,
    );
    setSelectedKeys(new Set());
  };

  const handleBatchBackup = async () => {
    const unmanagedProjects = selectedMods
      .filter((m) => m.presence === 'unmanaged_only' && m.project_name)
      .map((m) => m.project_name as string);
    const hasOfficial = selectedMods.some((m) => m.presence === 'managed_at_risk');
    if (unmanagedProjects.length > 0) {
      await onIngestLocalProjects(unmanagedProjects);
    }
    if (hasOfficial) {
      await onRescueOfficialDir();
    }
    setSelectedKeys(new Set());
  };

  const handleEnableOnlyFiltered = async () => {
    const activeProjects = new Set(
      filteredMods.map((m) => m.project_name).filter((n): n is string => Boolean(n)),
    );
    const items: ModStateBatchItem[] = localMods
      .filter((m) => Boolean(m.project_name))
      .map((m) => ({
        project_name: m.project_name as string,
        enabled: activeProjects.has(m.project_name as string),
      }));
    if (items.length === 0) return;
    await onBatchUpdateStates(items, `已仅启用当前筛选结果中的 ${activeProjects.size} 个模组`);
  };

  const handleDropRow = async (targetKey: string) => {
    if (!draggingKey || draggingKey === targetKey) {
      setDraggingKey(null);
      setDragOverKey(null);
      return;
    }
    const ordered = [...localMods];
    const fromIdx = ordered.findIndex((m) => m.key === draggingKey);
    const toIdx = ordered.findIndex((m) => m.key === targetKey);
    setDraggingKey(null);
    setDragOverKey(null);
    if (fromIdx === -1 || toIdx === -1) return;

    const [moved] = ordered.splice(fromIdx, 1);
    ordered.splice(toIdx, 0, moved);

    const patches: ModStateBatchItem[] = ordered
      .filter((m) => Boolean(m.project_name))
      .map((m, idx) => ({
        project_name: m.project_name as string,
        load_order: idx + 1,
      }));
    await onBatchUpdateStates(patches, `已更新加载顺序（${moved.name} → #${String(toIdx + 1).padStart(2, '0')}）`);
  };

  const formatRefs = (mod: ModRecord) => {
    const parts: string[] = [];
    if (mod.in_main_save) parts.push('主存档');
    else if (mod.save_refs.length > 0) parts.push(`${mod.save_refs.length} 存档`);
    if (mod.preset_ref_count > 0) parts.push(`${mod.preset_ref_count} 预设`);
    return parts.length > 0 ? parts.join(' + ') : '无引用';
  };

  const filterPills: { id: QuickFilter; label: string; count: number; danger?: boolean }[] = [
    { id: 'all', label: '全部', count: counts.all },
    { id: 'enabled', label: '已启用', count: counts.enabled },
    { id: 'disabled', label: '已停用', count: counts.disabled },
    { id: 'unbacked', label: '未备份', count: counts.unbacked },
    { id: 'pak', label: '独立 .pak 模组', count: counts.pak },
    { id: 'official', label: '官方目录', count: counts.official, danger: counts.official > 0 },
  ];

  return (
    <div className="px-8 py-6">
      <div className="max-w-[1160px] mx-auto space-y-5">
        {/* 1. 顶部安全保护提示条 + 紧凑拖入备份上传条 */}
        <div className="space-y-3">
          {!bannerDismissed && (
            <div
              className={`flex items-center justify-between px-3.5 py-2 rounded-xl border ${
                gameRunning
                  ? 'bg-amber-50/60 border-amber-200/80'
                  : 'bg-[#FAFAFA] border-zinc-200/90'
              }`}
            >
              <div className="flex items-center gap-2 text-[12px]">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    gameRunning ? 'bg-amber-500' : 'bg-emerald-500'
                  }`}
                />
                <span className={gameRunning ? 'text-amber-800 font-medium' : 'text-zinc-600'}>
                  {gameRunning
                    ? '检测到 inZOI 正在运行：修改模组启停、加载顺序或移除文件前将触发安全确认。'
                    : lockWritesWhenRunning
                      ? '游戏运行保护已就绪：检测到 inZOI 运行时修改启停将自动触发二次确认。'
                      : '游戏运行写盘保护当前已在设置中关闭。'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setBannerDismissed(true)}
                className="w-6 h-6 rounded-full flex items-center justify-center text-zinc-400 hover:bg-zinc-200/60 hover:text-zinc-800 transition-colors"
                title="关闭提示"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* 拖拽上传条 */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              if (e.dataTransfer.files.length > 0) {
                void onUploadFiles(e.dataTransfer.files);
              }
            }}
            className={`flex items-center justify-between px-4 py-2.5 rounded-xl border border-dashed transition-colors ${
              dragActive
                ? 'border-zinc-900 bg-zinc-50'
                : 'border-zinc-300/90 bg-white hover:bg-[#FAFAFA]'
            }`}
          >
            <div className="flex items-center gap-2.5 text-[12px] text-zinc-600">
              <Upload className="w-4 h-4 text-zinc-400 shrink-0" />
              <span>拖拽 .zip / .pak 模组文件至此处，自动备份至安全库并防清空部署</span>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".zip,.pak"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  void onUploadFiles(e.target.files);
                  e.target.value = '';
                }
              }}
            />
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => fileInputRef.current?.click()}
              className="h-7 px-3.5 rounded-full bg-white border border-zinc-200/90 text-zinc-800 text-[12px] font-medium hover:bg-zinc-100 transition-colors disabled:opacity-50 shrink-0"
            >
              {busyAction === 'upload' ? '入库中...' : '选择文件'}
            </button>
          </div>
        </div>

        {/* 2. 筛选与多选批量工具栏 */}
        <div className="space-y-2.5">
          {/* 第一行：搜索 + 来源筛选，左右对齐 */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative w-72 max-w-full shrink-0">
              <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="筛选模组名称、project_name 或作者..."
                className="w-full h-8 pl-8 pr-3 rounded-xl bg-white border border-zinc-200/90 text-[12px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 transition-colors"
              />
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <select
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value)}
                className="h-8 pl-3 pr-7 rounded-xl bg-white border border-zinc-200/90 text-[12px] text-zinc-700 focus:outline-none focus:border-zinc-900 cursor-pointer whitespace-nowrap"
              >
                <option value="all">按存档/预设筛选：全部来源</option>
                <option value="main_save">主存档必需</option>
                {snapshot.saves.map((s) => (
                  <option key={s.save_id} value={`save:${s.save_id}`}>
                    存档：{s.save_id}
                    {s.is_main ? ' (主)' : ''}
                  </option>
                ))}
                <option value="presets">Canvas 预设引用</option>
                <option value="unreferenced">未引用</option>
              </select>

              {sourceFilter !== 'all' && filteredMods.length > 0 && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleEnableOnlyFiltered()}
                  className="h-8 px-3 rounded-full bg-white border border-zinc-200/90 text-zinc-800 hover:bg-zinc-100 text-[12px] font-medium transition-colors whitespace-nowrap shrink-0"
                >
                  仅启用此筛选集
                </button>
              )}
            </div>
          </div>

          {/* 第二行：6 个快捷筛选胶囊 */}
          <div className="flex items-center gap-1.5 flex-wrap">
            {filterPills.map((pill) => {
              const active = quickFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setQuickFilter(pill.id)}
                  className={`h-7 px-3 rounded-full text-[12px] font-medium whitespace-nowrap transition-colors tabular-nums shrink-0 ${
                    active
                      ? 'bg-zinc-900 text-white'
                      : 'bg-zinc-100 text-zinc-600 hover:text-zinc-900 hover:bg-zinc-200/70'
                  }`}
                >
                  {pill.label}{' '}
                  <span
                    className={`ml-0.5 ${
                      active
                        ? 'opacity-80'
                        : pill.danger
                          ? 'text-rose-600 font-semibold'
                          : 'text-zinc-400'
                    }`}
                  >
                    {pill.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* 批量操作条 */}
          {selectedKeys.size > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2 rounded-xl bg-[#FAFAFA] border border-zinc-200/90">
              <div className="flex items-center gap-2 text-[12px] font-medium text-zinc-900">
                <span className="w-2 h-2 rounded-full bg-zinc-900" />
                <span className="tabular-nums">已选择 {selectedKeys.size} 项</span>
                <button
                  type="button"
                  onClick={handleInvertSelection}
                  className="ml-1 text-[11px] text-zinc-500 hover:text-zinc-900 underline underline-offset-2"
                >
                  反选当前列表
                </button>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleBatchToggle(true)}
                  className="h-7 px-3 rounded-full bg-white border border-zinc-200/90 text-zinc-800 text-[12px] font-medium hover:bg-zinc-100 transition-colors"
                >
                  批量启用
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleBatchToggle(false)}
                  className="h-7 px-3 rounded-full bg-white border border-zinc-200/90 text-zinc-800 text-[12px] font-medium hover:bg-zinc-100 transition-colors"
                >
                  批量停用
                </button>
                {selectedMods.some(
                  (m) => m.presence === 'unmanaged_only' || m.presence === 'managed_at_risk',
                ) && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleBatchBackup()}
                    className="h-7 px-3 rounded-full bg-zinc-900 text-white text-[12px] font-medium hover:bg-zinc-800 transition-colors"
                  >
                    备份至安全库
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedKeys(new Set())}
                  className="h-7 px-2.5 rounded-full text-[12px] font-medium text-zinc-500 hover:text-zinc-900 transition-colors"
                >
                  取消选择
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 3. 全宽紧凑模组管理表格 */}
        <div className="rounded-xl border border-zinc-200/90 bg-white overflow-x-auto">
          <table className="w-full min-w-[820px] text-left border-collapse">
            <thead>
              <tr className="border-b border-zinc-200/90 bg-[#FAFAFA] text-zinc-400 text-[11px] font-medium">
                <th className="w-10 py-2.5 pl-3.5 pr-1 whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleSelectAll}
                    aria-label="全选"
                    className="w-3.5 h-3.5 rounded border-zinc-300 accent-zinc-900 cursor-pointer"
                  />
                </th>
                <th className="w-7 py-2.5 px-1 whitespace-nowrap" title="拖拽调整加载顺序" />
                <th className="w-20 py-2.5 px-2 font-mono whitespace-nowrap">顺序</th>
                <th className="min-w-[220px] py-2.5 px-3 whitespace-nowrap">模组名称</th>
                <th className="w-40 py-2.5 px-3 whitespace-nowrap">状态</th>
                <th className="w-36 py-2.5 px-3 whitespace-nowrap">版本兼容性</th>
                <th className="w-32 py-2.5 px-3 whitespace-nowrap">被引用情况</th>
                <th className="w-20 py-2.5 px-3 text-center whitespace-nowrap">启停</th>
                <th className="w-12 py-2.5 pl-1 pr-3.5 text-right whitespace-nowrap">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 text-[13px]">
              {filteredMods.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-zinc-400 text-[13px]">
                    当前筛选条件下没有本地模组。
                  </td>
                </tr>
              ) : (
                filteredMods.map((mod, idx) => {
                  const isSelected = selectedKeys.has(mod.key);
                  const isDragOver = dragOverKey === mod.key;
                  const orderDisplay =
                    mod.load_order > 0
                      ? `#${String(mod.load_order).padStart(2, '0')}`
                      : `#${String(idx + 1).padStart(2, '0')}`;
                  return (
                    <tr
                      key={mod.key}
                      draggable={Boolean(mod.project_name)}
                      onDragStart={() => setDraggingKey(mod.key)}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragOverKey(mod.key);
                      }}
                      onDragLeave={() => {
                        if (dragOverKey === mod.key) setDragOverKey(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        void handleDropRow(mod.key);
                      }}
                      onDragEnd={() => {
                        setDraggingKey(null);
                        setDragOverKey(null);
                      }}
                      className={`transition-colors ${
                        isDragOver
                          ? 'bg-zinc-100/90 border-t-2 border-zinc-900'
                          : openMenuKey === mod.key
                            ? 'bg-[#FAFAFA]'
                            : 'hover:bg-[#FAFAFA]/80'
                      }`}
                    >
                      <td className="py-2.5 pl-3.5 pr-1">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleRow(mod.key)}
                          className="w-3.5 h-3.5 rounded border-zinc-300 accent-zinc-900 cursor-pointer"
                        />
                      </td>
                      <td className="py-2.5 px-1 text-zinc-300 hover:text-zinc-600 cursor-grab">
                        <GripVertical className="w-3.5 h-3.5" />
                      </td>
                      <td className="py-2.5 px-2 font-mono text-[12px] text-zinc-500 tabular-nums whitespace-nowrap">
                        {orderDisplay}
                      </td>
                      <td className="py-2.5 px-3 min-w-[220px]">
                        <span className={`font-medium leading-tight truncate block ${mod.enabled ? 'text-zinc-900' : 'text-zinc-500'}`} title={mod.project_name || mod.name}>
                          {mod.name}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${MOD_STATUS[mod.presence].tone}`}>
                          {mod.kind === 'pak' && mod.presence !== 'missing' ? '.pak' : MOD_STATUS[mod.presence].label}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <CompatBadge
                          status={mod.compat_status}
                          validatedGameVersion={mod.validated_game_version}
                          validationError={mod.validation_error}
                          kind={mod.kind}
                        />
                      </td>
                      <td className="py-2.5 px-3 text-[12px] text-zinc-600 whitespace-nowrap">
                        {formatRefs(mod)}
                      </td>
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        <ToggleSwitch
                          checked={mod.enabled}
                          disabled={!mod.project_name || busyAction !== null}
                          onChange={(next) => void handleToggleSingle(mod, next)}
                          ariaLabel={`切换 ${mod.name} 启停状态`}
                        />
                      </td>
                      <td className="py-2.5 pl-1 pr-3.5 text-right relative whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() =>
                            setOpenMenuKey((cur) => (cur === mod.key ? null : mod.key))
                          }
                          className={`w-7 h-7 rounded-full inline-flex items-center justify-center transition-colors ${
                            openMenuKey === mod.key
                              ? 'bg-zinc-200/70 text-zinc-900'
                              : 'text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900'
                          }`}
                          aria-label="更多操作"
                        >
                          <MoreHorizontal className="w-4 h-4" />
                        </button>

                        {openMenuKey === mod.key && (
                          <div
                            className="absolute right-3.5 top-10 z-30 w-44 py-1 rounded-xl bg-white border border-zinc-200/90 shadow-lg text-left whitespace-normal"
                            onMouseLeave={() => setOpenMenuKey(null)}
                          >
                            {mod.vault_item_id && (
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuKey(null);
                                  void onDeployVaultItem(mod.vault_item_id as string);
                                }}
                                className="w-full px-3 py-1.5 text-[12px] text-zinc-800 hover:bg-zinc-100 flex items-center gap-2 transition-colors"
                              >
                                <ArchiveRestore className="w-3.5 h-3.5 text-zinc-500" />
                                <span>重新防清空部署</span>
                              </button>
                            )}
                            {mod.presence === 'unmanaged_only' && mod.project_name && (
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuKey(null);
                                  void onIngestLocalProjects([mod.project_name as string]);
                                }}
                                className="w-full px-3 py-1.5 text-[12px] text-zinc-800 hover:bg-zinc-100 flex items-center gap-2 transition-colors"
                              >
                                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                                <span>备份至安全库</span>
                              </button>
                            )}
                            {mod.presence === 'managed_at_risk' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuKey(null);
                                  void onRescueOfficialDir();
                                }}
                                className="w-full px-3 py-1.5 text-[12px] text-amber-700 hover:bg-amber-50 flex items-center gap-2 transition-colors"
                              >
                                <ShieldCheck className="w-3.5 h-3.5 text-amber-600" />
                                <span>迁移备份至安全库</span>
                              </button>
                            )}
                            {mod.disk_path && (
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuKey(null);
                                  void onOpenPath(mod.disk_path as string);
                                }}
                                className="w-full px-3 py-1.5 text-[12px] text-zinc-800 hover:bg-zinc-100 flex items-center gap-2 transition-colors"
                              >
                                <FolderOpen className="w-3.5 h-3.5 text-zinc-500" />
                                <span>打开所在目录</span>
                              </button>
                            )}
                            {mod.vault_item_id && (
                              <>
                                <div className="my-1 border-t border-zinc-100" />
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenMenuKey(null);
                                    setPendingDelete(mod);
                                  }}
                                  className="w-full px-3 py-1.5 text-[12px] text-rose-600 hover:bg-rose-50 flex items-center gap-2 transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>移出安全库</span>
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 依赖联动校验确认框 */}
      <ConfirmDialog
        open={pendingDep !== null}
        title={
          pendingDep?.mode === 'disable'
            ? `停用「${pendingDep.target.name}」前确认`
            : `启用「${pendingDep?.target.name}」前置依赖提示`
        }
        description={
          pendingDep?.mode === 'disable'
            ? '检测到该模组仍被本地存档、预设或其他已启用模组引用，停用可能导致外观缺失或加载异常：'
            : '检测到该模组依赖的前置模组已安装在本地但处于停用状态，是否一并启用？'
        }
        confirmLabel={pendingDep?.mode === 'disable' ? '确认停用' : '连带启用依赖'}
        secondaryLabel={pendingDep?.mode === 'enable' ? '仅启用当前模组' : undefined}
        confirmTone={pendingDep?.mode === 'disable' ? 'amber' : 'primary'}
        busy={busyAction !== null}
        onCancel={() => setPendingDep(null)}
        onSecondary={
          pendingDep?.mode === 'enable' && pendingDep.target.project_name
            ? () => {
                const target = pendingDep.target;
                setPendingDep(null);
                void onBatchUpdateStates(
                  [{ project_name: target.project_name as string, enabled: true }],
                  `已启用 ${target.name}`,
                );
              }
            : undefined
        }
        onConfirm={() => {
          if (!pendingDep || !pendingDep.target.project_name) return;
          const action = pendingDep;
          setPendingDep(null);
          if (action.mode === 'disable') {
            void onBatchUpdateStates(
              [{ project_name: action.target.project_name as string, enabled: false }],
              `已停用 ${action.target.name}`,
            );
          } else {
            const batch: ModStateBatchItem[] = [
              { project_name: action.target.project_name as string, enabled: true },
              ...action.disabledDependencies
                .filter((d) => Boolean(d.project_name))
                .map((d) => ({ project_name: d.project_name as string, enabled: true })),
            ];
            void onBatchUpdateStates(
              batch,
              `已启用 ${action.target.name} 及 ${action.disabledDependencies.length} 项前置依赖`,
            );
          }
        }}
      >
        {pendingDep?.mode === 'disable' && (
          <div className="rounded-xl border border-zinc-200/90 bg-[#FAFAFA] p-3 space-y-1.5 text-[12px]">
            {pendingDep.affectedSaves.length > 0 && (
              <div className="flex items-center gap-2 text-zinc-700">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>被 {pendingDep.affectedSaves.length} 个存档引用：{pendingDep.affectedSaves.join('、')}</span>
              </div>
            )}
            {pendingDep.affectedPresetsCount > 0 && (
              <div className="flex items-center gap-2 text-zinc-700">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>被 {pendingDep.affectedPresetsCount} 个 Canvas 预设引用</span>
              </div>
            )}
            {pendingDep.dependentMods.length > 0 && (
              <div className="text-zinc-700">
                <span className="font-medium">以下已启用模组将其列为前置依赖：</span>
                <ul className="mt-1 list-disc list-inside text-zinc-600 space-y-0.5">
                  {pendingDep.dependentMods.map((m) => (
                    <li key={m.key}>{m.name}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
        {pendingDep?.mode === 'enable' && (
          <div className="rounded-xl border border-zinc-200/90 bg-[#FAFAFA] p-3 space-y-1 text-[12px]">
            {pendingDep.disabledDependencies.map((d) => (
              <div key={d.key} className="flex items-center justify-between text-zinc-700">
                <span className="truncate">{d.name}</span>
                <span className="text-zinc-400 shrink-0">当前已停用</span>
              </div>
            ))}
          </div>
        )}
      </ConfirmDialog>

      {/* 移出安全库确认框 */}
      <ConfirmDialog
        open={pendingDelete !== null}
        title={`移出安全库：${pendingDelete?.name ?? ''}`}
        description="选择是否同时移除游戏目录中的防清空部署文件。此操作不可撤销。"
        confirmLabel="移出并移除部署"
        secondaryLabel="仅移出安全库"
        confirmTone="danger"
        busy={busyAction !== null}
        onCancel={() => setPendingDelete(null)}
        onSecondary={() => {
          if (!pendingDelete?.vault_item_id) return;
          const id = pendingDelete.vault_item_id;
          setPendingDelete(null);
          void onDeleteVaultItem(id, false);
        }}
        onConfirm={() => {
          if (!pendingDelete?.vault_item_id) return;
          const id = pendingDelete.vault_item_id;
          setPendingDelete(null);
          void onDeleteVaultItem(id, true);
        }}
      />
    </div>
  );
}
