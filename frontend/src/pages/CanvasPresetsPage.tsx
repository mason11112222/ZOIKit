import { Download, ImageOff, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { PresetHealthBadge } from '../components/StatusBadge';
import type { ModRecord, PresetHealth, PresetRecord, ScanSnapshot } from '../types';

interface CanvasPresetsPageProps {
  snapshot: ScanSnapshot;
  busyAction: string | null;
  onStartDownloads: (modIds: number[]) => Promise<void>;
  onEnableOnlyPresetMods: (preset: PresetRecord) => Promise<void>;
}

export function CanvasPresetsPage({
  snapshot,
  busyAction,
  onStartDownloads,
  onEnableOnlyPresetMods,
}: CanvasPresetsPageProps) {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'appearance' | 'site'>('all');
  const [healthFilter, setHealthFilter] = useState<'all' | PresetHealth>('all');
  const [selectedKey, setSelectedKey] = useState<string | null>(
    snapshot.presets[0]?.preset_key ?? null,
  );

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
    for (const p of snapshot.presets) {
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
    };
  }, [snapshot.presets]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshot.presets.filter((p) => {
      if (categoryFilter === 'appearance' && p.category === 'site') return false;
      if (categoryFilter === 'site' && p.category !== 'site') return false;
      if (healthFilter === 'complete' && p.health !== 'complete') return false;
      if (healthFilter === 'missing_mods' && p.missing_mod_ids.length === 0) return false;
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

  return (
    <div className="flex h-full overflow-hidden">
      {/* 左侧画廊与筛选区 */}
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
                  placeholder="搜索预设标题、作者或目录名 gal-*..."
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

            <div className="text-[12px] text-zinc-500 tabular-nums shrink-0">
              <span className="text-zinc-900 font-medium">{counts.complete}</span> 完整
              <span className="mx-1.5 text-zinc-300">·</span>
              <span className="text-amber-700 font-medium">{counts.deferred}</span> 暂缓
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {(
              [
                { id: 'all', label: '全部', dot: '' },
                { id: 'complete', label: `已完整 ${counts.complete}`, dot: 'bg-emerald-500' },
                { id: 'missing_mods', label: `缺模组 ${counts.missingMods}`, dot: 'bg-rose-500' },
                { id: 'deferred', label: `暂缓 _DeferredMod ${counts.deferred}`, dot: 'bg-amber-500' },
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
          </div>
        </div>

        {/* 3 列画廊网格 */}
        {filtered.length === 0 ? (
          <div className="py-16 text-center text-[13px] text-zinc-400">
            没有匹配的 Canvas 预设。
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 pb-6">
            {filtered.map((preset) => {
              const isSelected = selectedPreset?.preset_key === preset.preset_key;
              return (
                <div
                  key={preset.preset_key}
                  onClick={() => setSelectedKey(preset.preset_key)}
                  className={`group rounded-xl bg-white overflow-hidden flex flex-col cursor-pointer transition-all duration-150 ${
                    isSelected
                      ? 'border-2 border-zinc-900'
                      : 'border border-zinc-200/90 hover:border-zinc-400'
                  }`}
                >
                  <div className="relative aspect-[4/3] bg-zinc-100 overflow-hidden">
                    {preset.thumbnail_url ? (
                      <img
                        src={preset.thumbnail_url}
                        alt={preset.title}
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center text-zinc-400 gap-1">
                        <ImageOff className="w-6 h-6" />
                        <span className="text-[11px]">无缩略图</span>
                      </div>
                    )}
                    <div className="absolute top-2.5 left-2.5">
                      <PresetHealthBadge
                        health={preset.health}
                        missingModsCount={preset.missing_mod_ids.length}
                      />
                    </div>
                  </div>
                  <div className="p-3 flex flex-col gap-1">
                    <div className="text-[13px] font-semibold text-zinc-900 truncate">
                      {preset.title}
                    </div>
                    <div className="text-[12px] text-zinc-500 truncate">
                      {preset.author ? `@${preset.author}` : preset.preset_id}
                    </div>
                    <div className="pt-1.5 mt-1 border-t border-zinc-100 text-[11px] text-zinc-400 flex items-center justify-between tabular-nums">
                      <span>
                        {preset.mod_ids.length} 模组 · {preset.texture_deps.length} 贴图 ·{' '}
                        {preset.printer3d_deps.length} 3D
                      </span>
                      {isSelected && <span className="text-zinc-900 font-medium">已选中</span>}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 右侧预设详情抽屉 (~380px) */}
      {selectedPreset && (
        <aside className="w-[380px] shrink-0 bg-white border-l border-zinc-200/90 flex flex-col overflow-y-auto">
          <div className="p-5 border-b border-zinc-100 flex flex-col gap-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-[16px] font-semibold text-zinc-900 leading-snug">
                  {selectedPreset.title}
                </h2>
                <div className="text-[12px] text-zinc-500 mt-0.5 truncate">
                  {selectedPreset.author ? `@${selectedPreset.author}` : selectedPreset.preset_id}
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
            <div className="px-2 py-1 rounded bg-zinc-100 font-mono text-[11px] text-zinc-600 truncate">
              Canvas/{selectedPreset.preset_key}
            </div>
          </div>

          <div className="p-5 border-b border-zinc-100 flex flex-col gap-3.5">
            <div className="aspect-[16/10] rounded-xl overflow-hidden bg-zinc-100 border border-zinc-200/80">
              {selectedPreset.thumbnail_url ? (
                <img
                  src={selectedPreset.thumbnail_url}
                  alt={selectedPreset.title}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-zinc-400 text-[12px]">
                  暂无预览图
                </div>
              )}
            </div>
            <div className="flex items-center gap-2">
              {selectedPreset.missing_mod_ids.length > 0 && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void onStartDownloads(selectedPreset.missing_mod_ids)}
                  className="flex-1 h-8 px-3 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white text-[12px] font-medium flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>一键补齐缺失 ({selectedPreset.missing_mod_ids.length})</span>
                </button>
              )}
              {selectedPreset.mod_ids.length > 0 && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void onEnableOnlyPresetMods(selectedPreset)}
                  className="h-8 px-3 rounded-full bg-white border border-zinc-200/90 text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900 text-[12px] font-medium transition-colors disabled:opacity-50"
                >
                  仅启用本预设模组
                </button>
              )}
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
                  return (
                    <div
                      key={ugcId}
                      className="p-2.5 rounded-lg border border-zinc-200/90 bg-white flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-[12px] font-medium text-zinc-900 truncate">
                          {mod?.name ?? `CurseForge Mod #${ugcId}`}
                        </div>
                        <div className="font-mono text-[11px] text-zinc-400 mt-0.5 tabular-nums">
                          ugc_id: {ugcId}
                        </div>
                      </div>
                      {!isMissing ? (
                        <span className="shrink-0 px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[11px] font-medium">
                          已安装
                        </span>
                      ) : mod?.allow_mod_distribution === true ? (
                        <span className="shrink-0 px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[11px] font-medium">
                          支持直链
                        </span>
                      ) : (
                        <span className="shrink-0 px-2 py-0.5 rounded bg-amber-50 text-amber-700 text-[11px] font-medium">
                          需网页获取
                        </span>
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
      )}
    </div>
  );
}
