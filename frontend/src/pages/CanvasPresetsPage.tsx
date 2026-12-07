import { Check, ExternalLink, Globe, HelpCircle, ImageOff, Search, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PresetHealthBadge } from '../components/StatusBadge';
import { getDesktopApi, openExternalUrl } from '../desktop';
import type { ModRecord, PresetHealth, PresetRecord, ScanSnapshot } from '../types';

const CARD_SIZE_KEY = 'zoikit:presets:card-size';
const TOOLBAR_BUTTON = 'h-7 rounded-full border border-zinc-200 px-3 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-50';

interface CanvasPresetsPageProps {
  snapshot: ScanSnapshot;
  busyAction: string | null;
  onOpenCanvasUrl: (url: string) => void;
  initialSelectedPresetKey?: string | null;
  onConsumeInitialPresetKey?: () => void;
  onDeletePresetsBatch: (keys: string[], onDeleted: () => void) => Promise<void>;
  onDeletePreset: (preset: PresetRecord) => Promise<void>;
  onPromotePresets: (keys: string[]) => Promise<void>;
  onCleanupDuplicates: (presetKey?: string) => Promise<void>;
  onEnableOnlyPresetMods: (preset: PresetRecord) => Promise<void>;
}

export function CanvasPresetsPage({
  snapshot,
  busyAction,
  onOpenCanvasUrl,
  initialSelectedPresetKey,
  onConsumeInitialPresetKey,
  onDeletePreset,
  onDeletePresetsBatch,
  onPromotePresets,
  onCleanupDuplicates,
  onEnableOnlyPresetMods,
}: CanvasPresetsPageProps) {
  const hasCanvasView = Boolean(getDesktopApi()?.canvas);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'appearance' | 'site'>('all');
  const [healthFilter, setHealthFilter] = useState<'all' | 'unavailable' | PresetHealth>('all');
  const [selectedKey, setSelectedKey] = useState(initialSelectedPresetKey ?? null);
  const [deleteConfirmationOpen, setDeleteConfirmationOpen] = useState(false);
  const [maintenance, setMaintenance] = useState<
    { kind: 'promote'; keys: string[] } | { kind: 'cleanup'; count: number; presetKey?: string } | null
  >(null);
  const promoteKeys = snapshot.presets.filter((preset) => preset.can_promote).map((preset) => preset.preset_key);
  const deferredReady = snapshot.health.deferred_ready_presets ?? promoteKeys.length;
  const duplicateDeferred = snapshot.health.duplicate_deferred_presets ??
    snapshot.presets.filter((preset) => preset.has_active_duplicate).length;

  const [cardSize, setCardSize] = useState<'small' | 'large'>(() => {
    try {
      return localStorage.getItem(CARD_SIZE_KEY) === 'large' ? 'large' : 'small';
    } catch {
      return 'small';
    }
  });
  const [batchMode, setBatchMode] = useState(false);
  const [batchSelection, setBatchSelection] = useState<Set<string>>(() => new Set());
  const [batchConfirmationOpen, setBatchConfirmationOpen] = useState(false);
  const selectedBatchKeys = snapshot.presets
    .filter((preset) => batchSelection.has(preset.preset_key))
    .map((preset) => preset.preset_key);

  function updateCardSize(size: 'small' | 'large') {
    setCardSize(size);
    try {
      localStorage.setItem(CARD_SIZE_KEY, size);
    } catch {
      // Storage can be unavailable in the browser.
    }
  }

  function exitBatchMode() {
    setBatchMode(false);
    setBatchSelection(new Set());
  }

  function activateCard(key: string) {
    if (!batchMode) {
      setSelectedKey(key);
      return;
    }
    setBatchSelection((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  useEffect(() => {
    if (initialSelectedPresetKey) {
      setSelectedKey(initialSelectedPresetKey);
      onConsumeInitialPresetKey?.();
    }
  }, [initialSelectedPresetKey, onConsumeInitialPresetKey]);

  const modByUgc = useMemo(() => {
    const map = new Map<number, ModRecord>();
    for (const m of snapshot.mods) {
      if (m.ugc_id !== null) map.set(m.ugc_id, m);
    }
    return map;
  }, [snapshot.mods]);

  const counts = useMemo(() => {
    let appearance = 0;
    let site = 0;
    let complete = 0;
    let missingMods = 0;
    let deferred = 0;
    let missingAssets = 0;
    let unavailable = 0;
    for (const p of snapshot.presets) {
      if ((p.unavailable_mod_count ?? 0) > 0) unavailable++;
      if (p.category === 'site') site++;
      else appearance++;
      if (p.health === 'complete') complete++;
      if (p.health === 'missing_mods') missingMods++;
      if (p.health === 'deferred' || p.is_deferred) deferred++;
      if (p.health === 'missing_assets' || p.missing_textures.length > 0 || p.missing_3d.length > 0) {
        missingAssets++;
      }
    }
    return {
      all: snapshot.presets.length,
      appearance,
      site,
      complete,
      missingMods,
      deferred,
      missingAssets,
      unavailable,
    };
  }, [snapshot.presets]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshot.presets.filter((p) => {
      if (categoryFilter === 'appearance' && p.category === 'site') return false;
      if (categoryFilter === 'site' && p.category !== 'site') return false;
      if (healthFilter === 'unavailable' && (p.unavailable_mod_count ?? 0) <= 0) return false;
      if (healthFilter === 'complete' && p.health !== 'complete') return false;
      if (healthFilter === 'missing_mods' && p.health !== 'missing_mods') return false;
      if (healthFilter === 'deferred' && !p.is_deferred && p.health !== 'deferred') return false;
      if (
        healthFilter === 'missing_assets' &&
        p.missing_textures.length === 0 &&
        p.missing_3d.length === 0
      ) {
        return false;
      }
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.author.toLowerCase().includes(q) ||
        p.preset_id.toLowerCase().includes(q) ||
        p.preset_key.toLowerCase().includes(q)
      );
    });
  }, [snapshot.presets, categoryFilter, healthFilter, search]);

  const selectedPreset = useMemo(
    () => snapshot.presets.find((p) => p.preset_key === selectedKey) ?? null,
    [snapshot.presets, selectedKey],
  );

  useEffect(() => {
    if (selectedKey && !selectedPreset) {
      setSelectedKey(null);
      setDeleteConfirmationOpen(false);
    }
  }, [selectedKey, selectedPreset]);

  return (
    <div className="flex h-full overflow-hidden">
      {/* 画廊与筛选区（详情抽屉改为浮层，永不挤压网格） */}
      <div className="flex-1 flex flex-col overflow-y-auto px-8 py-6 gap-5 min-w-0">
        {/* 筛选工具栏 */}
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div className="flex items-center gap-3 flex-1 min-w-[260px] flex-wrap">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索预设标题..."
                  className="w-full h-8 pl-8 pr-3 rounded-xl bg-white border border-zinc-200/90 text-[12px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 transition-colors"
                />
              </div>

              <div className="flex items-center p-0.5 rounded-full bg-zinc-100">
                {(
                  [
                    ['all', `全部 ${counts.all}`],
                    ['appearance', `人物穿搭 ${counts.appearance}`],
                    ['site', `地产建筑 ${counts.site}`],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setCategoryFilter(id)}
                    className={`px-3 py-1 rounded-full text-[12px] font-medium transition-colors tabular-nums ${
                      categoryFilter === id
                        ? 'bg-white text-zinc-900 shadow-xs'
                        : 'text-zinc-500 hover:text-zinc-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div role="group" aria-label="预设卡片尺寸" className="flex items-center rounded-full bg-zinc-100 p-0.5">
                {(['small', 'large'] as const).map((size) => (
                  <button
                    key={size}
                    type="button"
                    aria-pressed={cardSize === size}
                    onClick={() => updateCardSize(size)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${cardSize === size ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600 hover:text-zinc-900'}`}
                  >
                    {size === 'small' ? '小图标' : '大图标'}
                  </button>
                ))}
              </div>
              <button type="button" className={TOOLBAR_BUTTON} aria-pressed={batchMode}
                disabled={busyAction !== null} onClick={() => {
                  if (batchMode) exitBatchMode();
                  else {
                    setSelectedKey(null);
                    setBatchMode(true);
                  }
                }}>
                {batchMode ? '退出批量管理' : '批量管理'}
              </button>
            </div>
            <div className="text-[12px] text-zinc-500 tabular-nums shrink-0">
              <span className="text-zinc-900 font-medium">{counts.complete}</span> 完整
              <span className="mx-1.5 text-zinc-300">·</span>
              <span className="text-zinc-700 font-medium">{counts.deferred}</span> 暂缓
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {(
              [
                { id: 'all', label: '全部', dot: '' },
                { id: 'complete', label: `已完整 ${counts.complete}`, dot: 'bg-emerald-500' },
                { id: 'missing_mods', label: `缺模组 ${counts.missingMods}`, dot: 'bg-rose-500' },
                { id: 'unavailable', label: `含失效前置 ${counts.unavailable}`, dot: 'bg-rose-500' },
                { id: 'deferred', label: `暂缓 ${counts.deferred}`, dot: 'bg-amber-500' },
                {
                  id: 'missing_assets',
                  label: `缺贴图/3D 打印 ${counts.missingAssets}`,
                  dot: 'bg-amber-500',
                },
              ] as const
            ).map((pill) => {
              const active = healthFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setHealthFilter(pill.id)}
                  className={`h-7 px-3 rounded-full text-[11px] font-medium flex items-center gap-1.5 transition-colors tabular-nums ${
                    active
                      ? 'bg-zinc-900 text-white'
                      : 'bg-white border border-zinc-200/90 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900'
                  }`}
                >
                  {pill.dot && <span className={`w-1.5 h-1.5 rounded-full ${pill.dot}`} />}
                  <span>{pill.label}</span>
                </button>
              );
            })}

            {/* 筛选状态说明问号悬浮卡 */}
            <div className="relative group inline-flex items-center ml-0.5">
              <button
                type="button"
                aria-label="查看筛选状态说明"
                className="w-6 h-6 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 transition-colors"
              >
                <HelpCircle className="w-4 h-4" />
              </button>
              <div className="pointer-events-none opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 group-focus-within:opacity-100 group-focus-within:translate-y-0 transition-all duration-150 absolute right-0 top-full mt-2 z-30 w-[330px] rounded-xl bg-white border border-zinc-200/90 shadow-lg p-3.5 text-[12px] text-zinc-600 space-y-2.5">
                <div className="font-semibold text-zinc-900">状态筛选说明</div>
                <div className="space-y-2 leading-relaxed">
                  <div className="flex items-start gap-2">
                    <span className="w-2 h-2 rounded-full bg-rose-500 mt-1.5 shrink-0" />
                    <p><span className="font-medium text-zinc-900">含失效前置</span> · CurseForge 元数据同步确认缺失的前置模组已删除或受限，或 Canvas 帖子标记了不可用的前置模组。</p>
                  </div>
                  <div className="flex items-start gap-2">
                    <span className="w-2 h-2 rounded-full bg-rose-500 mt-1.5 shrink-0" />
                    <div>
                      <span className="font-medium text-zinc-900">缺模组：</span>
                      位于正常预设目录、游戏内可见，但依赖的 CurseForge 模组尚未装齐，直接套用会出现缺头发/衣服。
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <span className="w-2 h-2 rounded-full bg-amber-500 mt-1.5 shrink-0" />
                    <div>
                      <span className="font-medium text-zinc-900">缺前置待补：</span>
                      前置模组仍有缺失，游戏暂未加载。
                    </div>
                  </div>
                  <p><span className="font-medium text-emerald-700">前置已齐 · 待生效</span> · 可移入正式目录供游戏加载。</p>
                  <p><span className="font-medium text-zinc-900">重复副本</span> · 正式目录已有同名预设，可清理暂缓副本。</p>
                  <div className="flex items-start gap-2">
                    <span className="w-2 h-2 rounded-full bg-amber-500 mt-1.5 shrink-0" />
                    <div>
                      <span className="font-medium text-zinc-900">缺贴图 / 3D 打印：</span>
                      缺少本地自定义贴图或 AI 3D 打印资产（非 CurseForge 模组，需重新从 Canvas 同步或找回本地文件）。
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {(duplicateDeferred > 0 || deferredReady > 0) && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-zinc-200/90 bg-zinc-50 px-3 py-2">
            {duplicateDeferred > 0 && (
              <button type="button" className={`${TOOLBAR_BUTTON} bg-white tabular-nums`} disabled={busyAction !== null}
                onClick={() => setMaintenance({ kind: 'cleanup', count: duplicateDeferred })}>
                一键清理重复副本（{duplicateDeferred}）
              </button>
            )}
            {deferredReady > 0 && (
              <button type="button" className={`${TOOLBAR_BUTTON} bg-white tabular-nums`} disabled={busyAction !== null}
                onClick={() => setMaintenance({ kind: 'promote', keys: promoteKeys })}>
                一键移入生效（{deferredReady}）
              </button>
            )}
          </div>
        )}

        {batchMode && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={TOOLBAR_BUTTON} disabled={busyAction !== null || !filtered.length}
              onClick={() => setBatchSelection((previous) => new Set([...previous, ...filtered.map((p) => p.preset_key)]))}>
              全选当前
            </button>
            <button type="button" className={TOOLBAR_BUTTON} disabled={busyAction !== null || !selectedBatchKeys.length}
              onClick={() => setBatchSelection(new Set())}>
              取消选择
            </button>
            <button type="button" className="h-7 rounded-full bg-rose-600 px-3 text-[11px] font-medium tabular-nums text-white hover:bg-rose-700 disabled:opacity-50"
              disabled={busyAction !== null || !selectedBatchKeys.length} onClick={() => setBatchConfirmationOpen(true)}>
              删除选中 ({selectedBatchKeys.length})
            </button>
          </div>
        )}

        {/* 4–5 列画廊网格（与 CurseForge 商店密度一致） */}
        {filtered.length === 0 ? (
          <div className="py-16 text-center text-[13px] text-zinc-400">
            没有匹配的 Canvas 预设。
          </div>
        ) : (
          <div className={`grid gap-4 pb-8 ${cardSize === 'large' ? 'grid-cols-2 md:grid-cols-3 xl:grid-cols-4' : 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5'}`}>
            {filtered.map((preset) => {
              const isSelected = batchMode ? batchSelection.has(preset.preset_key) : selectedPreset?.preset_key === preset.preset_key;
              const unavailable = preset.unavailable_mod_count ?? 0;
              return (
                <button
                  type="button"
                  key={preset.preset_key}
                  aria-label={preset.title}
                  aria-pressed={batchMode ? isSelected : undefined}
                  onClick={() => activateCard(preset.preset_key)}
                  className={`group relative rounded-xl text-left bg-white overflow-hidden flex flex-col cursor-pointer transition-all duration-200 ${
                    isSelected
                      ? 'ring-2 ring-zinc-900 border-zinc-900'
                      : 'border border-zinc-200/90 hover:border-zinc-300'
                  }`}
                >
                  <div className="relative w-full aspect-square bg-zinc-100 overflow-hidden">
                    {batchMode && (
                      <span aria-hidden="true" className={`absolute right-2 top-2 z-10 grid h-5 w-5 place-items-center rounded-md border ${isSelected ? 'border-zinc-900 bg-zinc-900 text-white' : 'border-zinc-300 bg-white'}`}>
                        {isSelected && <Check className="h-3.5 w-3.5" />}
                      </span>
                    )}
                    {preset.thumbnail_url ? (
                      <img
                        src={preset.thumbnail_url}
                        alt={preset.title}
                        loading="lazy"
                        className="w-full h-full object-cover object-top transition-transform duration-300 ease-out group-hover:scale-105"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center text-zinc-400 gap-1">
                        <ImageOff className="w-6 h-6" />
                        <span className="text-[11px]">无缩略图</span>
                      </div>
                    )}
                    <div className="absolute top-2 left-2 z-10">
                      <PresetHealthBadge
                        health={preset.health}
                        missingModsCount={preset.missing_mod_ids.length}
                        hasActiveDuplicate={preset.has_active_duplicate}
                        canPromote={preset.can_promote}
                      />
                    </div>
                    {/* 悬浮时淡入的底部渐变与白色预设标题，静态时图片保持干净 */}
                    <div className="absolute inset-x-0 bottom-0 pt-12 pb-3 px-3 bg-gradient-to-t from-black/80 via-black/45 to-transparent opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all duration-200 ease-out pointer-events-none">
                      <div className="text-[15px] font-semibold text-white leading-snug line-clamp-2">
                        {preset.title}
                      </div>
                    </div>
                  </div>
                  <div className={`flex w-full flex-wrap items-center justify-between gap-x-2 gap-y-1 bg-white ${cardSize === 'large' ? 'px-3 py-3' : 'px-2.5 py-2'}`}>
                    <div className="text-[11px] text-zinc-500 tabular-nums truncate">
                      {preset.mod_ids.length} 模组 · {preset.texture_deps.length} 贴图 ·{' '}
                      {preset.printer3d_deps.length} 3D
                    </div>
                    {unavailable > 0 && (
                      <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] tabular-nums text-rose-600">
                        含 {unavailable} 项失效前置
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={batchConfirmationOpen}
        title="批量删除预设"
        description={`将删除选中的 ${selectedBatchKeys.length} 个本地预设文件夹。已安装的模组会保留。删除后无法恢复。`}
        confirmLabel="删除选中预设"
        confirmTone="danger"
        busy={busyAction !== null}
        onCancel={() => setBatchConfirmationOpen(false)}
        onConfirm={() => {
          setBatchConfirmationOpen(false);
          if (selectedBatchKeys.length) void onDeletePresetsBatch(selectedBatchKeys, exitBatchMode);
        }}
      />

      {/* 浮层滑出预设详情抽屉 */}
      {selectedPreset && (
        <>
          <div
            className="fixed inset-0 z-40 bg-zinc-900/20 backdrop-blur-[1px]"
            onClick={() => setSelectedKey(null)}
          />
          <aside className="fixed right-0 top-0 bottom-0 z-50 w-[520px] max-w-[92vw] bg-white border-l border-zinc-200/90 shadow-2xl flex flex-col overflow-y-auto">
            <div className="p-6 border-b border-zinc-100 flex items-start justify-between gap-3">
              <div className="min-w-0 flex flex-col gap-2">
                <h2 className="text-[18px] font-semibold text-zinc-900 leading-snug">
                  {selectedPreset.title}
                </h2>
                <div className="flex items-center gap-2 flex-wrap">
                  <PresetHealthBadge
                    health={selectedPreset.health}
                    missingModsCount={selectedPreset.missing_mod_ids.length}
                    hasActiveDuplicate={selectedPreset.has_active_duplicate}
                    canPromote={selectedPreset.can_promote}
                  />
                  <span className="px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-600 text-[11px] font-medium">
                    {selectedPreset.category === 'site' ? '地产建筑' : '人物穿搭'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedKey(null)}
                className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900 transition-colors shrink-0"
                title="关闭详情"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 border-b border-zinc-100 flex flex-col gap-3.5">
              <div className="aspect-[16/10] rounded-xl overflow-hidden bg-zinc-100 border border-zinc-200/80">
                {selectedPreset.thumbnail_url ? (
                  <img
                    src={selectedPreset.thumbnail_url}
                    alt={selectedPreset.title}
                    className="w-full h-full object-cover object-top"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-zinc-400 text-[12px]">
                    暂无预览图
                  </div>
                )}
              </div>
              {selectedPreset.has_active_duplicate && (
                <p className="text-[12px] text-zinc-600">正式目录已存在此预设，当前为暂缓区冗余副本。</p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {selectedPreset.can_promote && (
                  <button type="button" className={TOOLBAR_BUTTON} disabled={busyAction !== null}
                    onClick={() => setMaintenance({ kind: 'promote', keys: [selectedPreset.preset_key] })}>
                    移入正式目录生效
                  </button>
                )}
                {selectedPreset.has_active_duplicate && (
                  <button type="button" className={TOOLBAR_BUTTON} disabled={busyAction !== null}
                    onClick={() => setMaintenance({ kind: 'cleanup', count: 1, presetKey: selectedPreset.preset_key })}>
                    清理此重复副本
                  </button>
                )}
                {/^gal-/i.test(selectedPreset.preset_id) && (
                  <button
                    type="button"
                    onClick={() => {
                      const url = `https://canvas.playinzoi.com/zh-CN/creation/${encodeURIComponent(selectedPreset.preset_id)}`;
                      if (hasCanvasView) onOpenCanvasUrl(url);
                      else void openExternalUrl(url);
                    }}
                    className="inline-flex h-8 items-center gap-1.5 rounded-full border border-zinc-200/90 bg-white px-3.5 text-[12px] font-medium text-zinc-700 hover:border-zinc-300 hover:bg-zinc-50"
                  >
                    {hasCanvasView ? <Globe size={14} /> : <ExternalLink size={14} />}
                    {hasCanvasView ? '在内置 Canvas 打开原帖' : '在 Canvas 打开原帖'}
                  </button>
                )}
                {selectedPreset.mod_ids.length > 0 && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void onEnableOnlyPresetMods(selectedPreset)}
                    className="h-8 px-3 rounded-full bg-white border border-zinc-200/90 text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900 text-[12px] font-medium transition-colors disabled:opacity-50"
                  >
                    仅启用此预设模组
                  </button>
                )}
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => setDeleteConfirmationOpen(true)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-3 text-[12px] font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  删除预设
                </button>
              </div>
            </div>

            {/* 缺失的 CurseForge 模组 */}
            <div className="p-5 border-b border-zinc-100 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h3 className="text-[12px] font-semibold text-zinc-900 tabular-nums">
                  前置 CurseForge 模组 ({selectedPreset.mod_ids.length})
                </h3>
                {selectedPreset.missing_mod_ids.length > 0 ? (
                  <span className="text-[11px] text-rose-600 font-medium tabular-nums">
                    缺 {selectedPreset.missing_mod_ids.length} 项
                  </span>
                ) : (
                  <span className="text-[11px] text-emerald-700 font-medium">全部就绪</span>
                )}
              </div>

              {selectedPreset.mod_ids.length === 0 ? (
                <div className="text-[12px] text-zinc-400">该预设无外部 CurseForge 模组依赖。</div>
              ) : (
                <div className="flex flex-col gap-2">
                  {selectedPreset.mod_ids.map((ugcId) => {
                    const mod = modByUgc.get(ugcId);
                    const isMissing = selectedPreset.missing_mod_ids.includes(ugcId);
                    const name = mod?.name ?? `CurseForge Mod #${ugcId}`;
                    const isUnavailable = selectedPreset.unavailable_mod_ids?.includes(ugcId);
                    return (
                      <div
                        key={ugcId}
                        className="p-2.5 rounded-lg border border-zinc-200/90 bg-white flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-[12px] font-medium text-zinc-900 truncate">
                            {name}
                          </div>
                          <div className="font-mono text-[11px] text-zinc-400 mt-0.5 tabular-nums">
                            ugc_id: {ugcId}
                          </div>
                        </div>
                        {!isMissing ? (
                          <span className="shrink-0 px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[11px] font-medium">
                            已安装
                          </span>
                        ) : isUnavailable ? (
                          <span className="shrink-0 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-600">
                            已失效 / 查无此模组
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="h-7 shrink-0 rounded-full border border-zinc-200 px-2.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100"
                            onClick={() => void openExternalUrl(mod?.cf_url || `https://www.curseforge.com/projects/${ugcId}`)}
                          >
                            去网页订阅
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 本地贴图与 3D 打印资产 */}
            <div className="p-5 flex flex-col gap-3">
              <h3 className="text-[12px] font-semibold text-zinc-900 tabular-nums">
                本地贴图与 3D 打印资产 (
                {selectedPreset.texture_deps.length + selectedPreset.printer3d_deps.length})
              </h3>
              <div className="flex flex-col divide-y divide-zinc-100 border border-zinc-200/90 rounded-lg bg-white text-[12px]">
                <div className="px-3 py-2.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        selectedPreset.missing_textures.length > 0 ? 'bg-amber-500' : 'bg-emerald-500'
                      }`}
                    />
                    <span className="text-zinc-800 truncate">MyTextures 自定义贴图</span>
                  </div>
                  <span
                    className={`text-[11px] shrink-0 tabular-nums ${
                      selectedPreset.missing_textures.length > 0 ? 'text-amber-700' : 'text-zinc-500'
                    }`}
                  >
                    {selectedPreset.texture_deps.length - selectedPreset.missing_textures.length}/
                    {selectedPreset.texture_deps.length} 已就绪
                    {selectedPreset.missing_textures.length > 0
                      ? ` · 缺 ${selectedPreset.missing_textures.length}`
                      : ''}
                  </span>
                </div>
                <div className="px-3 py-2.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        selectedPreset.missing_3d.length > 0 ? 'bg-amber-500' : 'bg-emerald-500'
                      }`}
                    />
                    <span className="text-zinc-800 truncate">My3DPrinter 3D 资产</span>
                  </div>
                  <span
                    className={`text-[11px] shrink-0 tabular-nums ${
                      selectedPreset.missing_3d.length > 0 ? 'text-amber-700' : 'text-zinc-500'
                    }`}
                  >
                    {selectedPreset.printer3d_deps.length - selectedPreset.missing_3d.length}/
                    {selectedPreset.printer3d_deps.length} 已就绪
                    {selectedPreset.missing_3d.length > 0
                      ? ` · 缺 ${selectedPreset.missing_3d.length}`
                      : ''}
                  </span>
                </div>
              </div>
            </div>
          </aside>
          <ConfirmDialog
            open={deleteConfirmationOpen}
            title="删除预设"
            description={`确定删除本地预设「${selectedPreset.title}」？此操作仅删除该预设目录，不会删除已安装的模组文件，删除后不可恢复。`}
            confirmLabel="删除预设"
            confirmTone="danger"
            busy={busyAction !== null}
            onCancel={() => setDeleteConfirmationOpen(false)}
            onConfirm={() => {
              setDeleteConfirmationOpen(false);
              void onDeletePreset(selectedPreset);
            }}
          />
        </>
      )}
      {maintenance && (
        <ConfirmDialog
          open
          title={maintenance.kind === 'cleanup' ? '清理重复副本' : '移入正式目录生效'}
          description={maintenance.kind === 'cleanup'
            ? `扫描发现 ${maintenance.count} 个重复副本。清理前会自动对比两份预设的贴图、3D 资产与文件数量，始终保留资产更丰富的版本并保留在正式目录。`
            : `将把 ${maintenance.keys.length} 个前置已齐的预设移入正式目录，供游戏加载。`}
          confirmLabel={maintenance.kind === 'cleanup' ? '清理重复副本' : '移入生效'}
          confirmTone={maintenance.kind === 'cleanup' ? 'danger' : 'primary'}
          busy={busyAction !== null}
          onCancel={() => setMaintenance(null)}
          onConfirm={() => {
            setMaintenance(null);
            if (maintenance.kind === 'cleanup') void onCleanupDuplicates(maintenance.presetKey);
            else void onPromotePresets(maintenance.keys);
          }}
        />
      )}
    </div>
  );
}
