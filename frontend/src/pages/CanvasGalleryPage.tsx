import type { ReactNode } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArchiveRestore, ExternalLink, ImageOff, Layers, Search, ShieldAlert, X } from 'lucide-react';
import { ModPresenceBadge, PresetHealthBadge } from '../components/StatusBadge';
import type { ModRecord, PresetRecord, ScanSnapshot } from '../types';

type CategoryFilter = 'all' | 'appearance' | 'deferred' | 'site';
type HealthFilter = 'all' | 'incomplete' | 'complete';

interface CanvasGalleryPageProps {
  snapshot: ScanSnapshot;
  onOpenMissingForPreset?: (presetKey: string) => void;
}

const CARD = 'rounded-xl border border-white/10 bg-[#181A1F]';
const INPUT_CLASS =
  'h-9 w-full rounded-lg border border-white/10 bg-[#20232A] pl-9 pr-9 text-sm text-[#ECEEF2] outline-none transition placeholder:text-[#949BA8]/70 focus:border-[#E86F51]/60 focus:ring-2 focus:ring-[#E86F51]/20';
const PILL_BASE =
  'inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition';
const PILL_ACTIVE = 'border-[#E86F51]/60 bg-[#E86F51]/10 text-[#E86F51]';
const PILL_IDLE =
  'border-white/10 bg-[#20232A] text-[#949BA8] hover:border-white/20 hover:text-[#ECEEF2]';

const CATEGORY_FILTERS: { value: CategoryFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'appearance', label: '人物预设' },
  { value: 'deferred', label: '暂缓 _DeferredMod' },
  { value: 'site', label: '地产预设' },
];

const HEALTH_FILTERS: { value: HealthFilter; label: string }[] = [
  { value: 'all', label: '全部状态' },
  { value: 'incomplete', label: '仅看缺件' },
  { value: 'complete', label: '已完整' },
];

function matchesCategory(preset: PresetRecord, category: CategoryFilter): boolean {
  switch (category) {
    case 'appearance':
      return preset.category === 'appearance';
    case 'site':
      return preset.category === 'site';
    case 'deferred':
      return (
        preset.is_deferred ||
        preset.health === 'deferred' ||
        preset.preset_id.includes('_DeferredMod') ||
        preset.preset_key.includes('_DeferredMod')
      );
    case 'all':
      return true;
  }
}

function matchesHealth(preset: PresetRecord, health: HealthFilter): boolean {
  if (health === 'complete') return preset.health === 'complete';
  if (health === 'incomplete') return preset.health !== 'complete';
  return true;
}

function matchesQuery(preset: PresetRecord, query: string): boolean {
  if (query.length === 0) return true;
  const needle = query.toLowerCase();
  return (
    preset.title.toLowerCase().includes(needle) ||
    preset.author.toLowerCase().includes(needle) ||
    preset.preset_id.toLowerCase().includes(needle)
  );
}

function Thumbnail({
  preset,
  className,
  size,
}: {
  preset: PresetRecord;
  className: string;
  size: 'card' | 'large';
}) {
  const [broken, setBroken] = useState(false);
  const url = preset.has_thumbnail ? preset.thumbnail_url : null;
  if (!url || broken) {
    return (
      <div
        className={`flex flex-col items-center justify-center gap-2 bg-[#20232A] text-[#949BA8] ${className}`}
        aria-hidden="true"
      >
        <ImageOff className={size === 'large' ? 'size-8' : 'size-6'} />
        {size === 'card' ? <span className="text-[11px]">暂无预览图</span> : null}
      </div>
    );
  }
  return (
    <img
      src={url}
      alt={preset.title || 'Canvas 预设预览'}
      loading="lazy"
      onError={() => setBroken(true)}
      className={`object-cover ${className}`}
    />
  );
}

function Chip({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'rose' | 'amber' }) {
  const tones: Record<string, string> = {
    muted: 'border-white/10 bg-white/[0.04] text-[#949BA8]',
    rose: 'border-[#E05A5A]/30 bg-[#E05A5A]/10 text-[#E05A5A]',
    amber: 'border-[#E5A93B]/30 bg-[#E5A93B]/10 text-[#E5A93B]',
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium tabular-nums ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

function SectionHeading({ title, count }: { title: string; count: number }) {
  return (
    <div className="flex items-center gap-2">
      <h3 className="text-xs font-semibold text-[#ECEEF2]">{title}</h3>
      <span className="rounded-full border border-white/10 bg-white/[0.04] px-1.5 text-[11px] text-[#949BA8] tabular-nums">
        {count}
      </span>
    </div>
  );
}

function GuidList({ items, tone }: { items: string[]; tone: 'amber' | 'rose' }) {
  const toneClass = tone === 'amber' ? 'text-[#E5A93B]' : 'text-[#E05A5A]';
  return (
    <ul className="space-y-1">
      {items.map((guid) => (
        <li
          key={guid}
          className={`break-all rounded-md border border-white/5 bg-[#20232A] px-2 py-1 font-mono text-[11px] ${toneClass}`}
        >
          {guid}
        </li>
      ))}
    </ul>
  );
}

function DetailDrawer({
  preset,
  modsByUgcId,
  onClose,
  onOpenMissingForPreset,
}: {
  preset: PresetRecord;
  modsByUgcId: Map<number, ModRecord>;
  onClose: () => void;
  onOpenMissingForPreset?: (presetKey: string) => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement as HTMLElement | null;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus?.();
    };
  }, [onClose]);

  const requiredMods = useMemo(
    () =>
      preset.mod_ids.map((ugcId) => {
        const record = modsByUgcId.get(ugcId);
        return {
          ugcId,
          record,
          missing: preset.missing_mod_ids.includes(ugcId) || record?.presence === 'missing',
        };
      }),
    [preset, modsByUgcId],
  );

  const hasIssues = preset.health !== 'complete';

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        aria-hidden="true"
        onClick={onClose}
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="preset-drawer-title"
        className="relative flex h-full w-full max-w-md flex-col border-l border-white/10 bg-[#181A1F] shadow-2xl shadow-black/50"
      >
        <header className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-[#949BA8]">预设详情</p>
            <p className="truncate font-mono text-[11px] text-[#949BA8]/70">{preset.preset_key}</p>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-[#949BA8] transition hover:bg-[#20232A] hover:text-[#ECEEF2]"
            aria-label="关闭详情"
          >
            <X className="size-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="aspect-[4/3] w-full overflow-hidden bg-[#20232A]">
            <Thumbnail preset={preset} className="size-full" size="large" />
          </div>

          <div className="space-y-5 px-4 py-4">
            <div className="space-y-1.5">
              <div className="flex items-start justify-between gap-3">
                <h2 id="preset-drawer-title" className="text-base font-semibold text-[#ECEEF2]">
                  {preset.title || '未命名预设'}
                </h2>
                <PresetHealthBadge
                  health={preset.health}
                  missingCount={preset.missing_mod_ids.length}
                />
              </div>
              <p className="text-xs text-[#949BA8]">作者 {preset.author || '未知'}</p>
              <p className="break-all font-mono text-[11px] text-[#949BA8]/70">
                preset_key：{preset.preset_key}
              </p>
            </div>

            <section className="space-y-2">
              <SectionHeading title="所需 CurseForge Mod" count={requiredMods.length} />
              {requiredMods.length === 0 ? (
                <p className="rounded-lg border border-white/10 bg-[#20232A] px-3 py-2 text-xs text-[#949BA8]">
                  该预设不依赖外部 Mod
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {requiredMods.map(({ ugcId, record, missing }) => (
                    <li
                      key={ugcId}
                      className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#20232A] px-3 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-[#ECEEF2]">
                          {record?.name || '未收录的 Mod'}
                        </p>
                        <p className="flex items-center gap-1.5 font-mono text-[11px] text-[#949BA8] tabular-nums">
                          {ugcId}
                          {record?.project_name ? (
                            <span className="truncate text-[#949BA8]/70">· {record.project_name}</span>
                          ) : null}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {record ? (
                          <ModPresenceBadge presence={record.presence} />
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full border border-[#E05A5A]/30 bg-[#E05A5A]/10 px-2 py-0.5 text-[11px] font-medium text-[#E05A5A]">
                            {missing ? '缺失' : '未收录'}
                          </span>
                        )}
                        {record?.cf_url ? (
                          <a
                            href={record.cf_url}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="rounded p-1 text-[#E86F51] transition hover:bg-[#E86F51]/10"
                            aria-label={`在 CurseForge 打开 ${record.name}`}
                          >
                            <ExternalLink className="size-3.5" />
                          </a>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {preset.missing_textures.length > 0 ? (
              <section className="space-y-2">
                <SectionHeading title="缺失贴图" count={preset.missing_textures.length} />
                <GuidList items={preset.missing_textures} tone="amber" />
              </section>
            ) : null}

            {preset.missing_3d.length > 0 ? (
              <section className="space-y-2">
                <SectionHeading title="缺失 3D 打印件" count={preset.missing_3d.length} />
                <GuidList items={preset.missing_3d} tone="rose" />
              </section>
            ) : null}

            {preset.missing_textures.length === 0 && preset.missing_3d.length === 0 ? (
              <p className="text-[11px] text-[#3FB984]">贴图与 3D 打印依赖均已就绪</p>
            ) : null}
          </div>
        </div>

        <footer className="border-t border-white/10 px-4 py-3">
          {onOpenMissingForPreset ? (
            <button
              type="button"
              onClick={() => onOpenMissingForPreset(preset.preset_key)}
              className={`inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg px-4 text-sm font-medium transition ${
                hasIssues
                  ? 'bg-[#E86F51] text-white hover:bg-[#D85E40]'
                  : 'border border-white/10 bg-[#20232A] text-[#ECEEF2] hover:border-white/20'
              }`}
            >
              <ShieldAlert className="size-4" />
              查看缺失清单
            </button>
          ) : null}
        </footer>
      </aside>
    </div>
  );
}

export default function CanvasGalleryPage({ snapshot, onOpenMissingForPreset }: CanvasGalleryPageProps) {
  const { presets } = snapshot;
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [health, setHealth] = useState<HealthFilter>('all');
  const [query, setQuery] = useState('');
  const [openKey, setOpenKey] = useState<string | null>(null);

  const modsByUgcId = useMemo(() => {
    const map = new Map<number, ModRecord>();
    for (const mod of snapshot.mods) {
      if (mod.ugc_id !== null && !map.has(mod.ugc_id)) map.set(mod.ugc_id, mod);
    }
    return map;
  }, [snapshot.mods]);

  const counts = useMemo(
    () => ({
      all: presets.length,
      appearance: presets.filter((preset) => matchesCategory(preset, 'appearance')).length,
      deferred: presets.filter((preset) => matchesCategory(preset, 'deferred')).length,
      site: presets.filter((preset) => matchesCategory(preset, 'site')).length,
    }),
    [presets],
  );

  const filtered = useMemo(
    () =>
      presets.filter(
        (preset) =>
          matchesCategory(preset, category) &&
          matchesHealth(preset, health) &&
          matchesQuery(preset, query.trim()),
      ),
    [presets, category, health, query],
  );

  const selected = useMemo(
    () => (openKey === null ? null : (presets.find((preset) => preset.preset_key === openKey) ?? null)),
    [openKey, presets],
  );

  const closeDrawer = () => setOpenKey(null);

  return (
    <div className="space-y-4">
      <section className={`${CARD} flex flex-col gap-3 p-3`}>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="预设分类">
            {CATEGORY_FILTERS.map((item) => {
              const active = category === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setCategory(item.value)}
                  className={`${PILL_BASE} ${active ? PILL_ACTIVE : PILL_IDLE}`}
                >
                  {item.label}
                  <span className="tabular-nums opacity-70">{counts[item.value]}</span>
                </button>
              );
            })}
          </div>
          <div className="relative w-full lg:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#949BA8]" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索标题、作者或预设 ID"
              aria-label="搜索预设"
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
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/5 pt-3">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="健康状态筛选">
            {HEALTH_FILTERS.map((item) => {
              const active = health === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setHealth(item.value)}
                  className={`${PILL_BASE} ${active ? PILL_ACTIVE : PILL_IDLE}`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
          <span className="text-[11px] text-[#949BA8] tabular-nums">
            共 {filtered.length} / {presets.length} 个预设
          </span>
        </div>
      </section>

      {presets.length === 0 ? (
        <div className={`${CARD} flex flex-col items-center gap-2 px-6 py-16 text-center`}>
          <ArchiveRestore className="size-7 text-[#949BA8]" />
          <p className="text-sm font-medium text-[#ECEEF2]">尚未检测到 Canvas 预设</p>
          <p className="text-xs text-[#949BA8]">请在游戏中保存人物或地产预设后重新扫描</p>
        </div>
      ) : filtered.length === 0 ? (
        <div className={`${CARD} flex flex-col items-center gap-2 px-6 py-16 text-center`}>
          <ImageOff className="size-7 text-[#949BA8]" />
          <p className="text-sm font-medium text-[#ECEEF2]">没有匹配的预设</p>
          <button
            type="button"
            onClick={() => {
              setCategory('all');
              setHealth('all');
              setQuery('');
            }}
            className="text-xs text-[#E86F51] transition hover:text-[#D85E40]"
          >
            重置筛选条件
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filtered.map((preset) => (
            <article
              key={preset.preset_key}
              className="group cursor-pointer overflow-hidden rounded-xl border border-white/10 bg-[#181A1F] transition hover:border-white/20 hover:bg-[#1C1F25] focus-within:border-[#E86F51]/50"
            >
              <button
                type="button"
                onClick={() => setOpenKey(preset.preset_key)}
                className="block w-full text-left focus:outline-none"
                aria-label={`查看 ${preset.title || '预设'} 详情`}
              >
                <div className="relative aspect-[4/3] w-full overflow-hidden">
                  <Thumbnail
                    preset={preset}
                    size="card"
                    className="size-full transition duration-300 group-hover:scale-[1.02]"
                  />
                  <div className="absolute right-2 top-2">
                    <PresetHealthBadge health={preset.health} missingCount={preset.missing_mod_ids.length} />
                  </div>
                </div>
                <div className="space-y-2 p-3">
                  <div className="space-y-0.5">
                    <h3 className="truncate text-sm font-semibold text-[#ECEEF2]">
                      {preset.title || '未命名预设'}
                    </h3>
                    <p className="truncate text-[11px] text-[#949BA8]">
                      {preset.author || '未知作者'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <Chip>
                      <Layers className="size-3" />
                      Mod {preset.mod_ids.length}
                    </Chip>
                    {preset.missing_textures.length > 0 ? (
                      <Chip tone="amber">缺贴图 {preset.missing_textures.length}</Chip>
                    ) : null}
                    {preset.missing_3d.length > 0 ? (
                      <Chip tone="rose">缺 3D {preset.missing_3d.length}</Chip>
                    ) : null}
                  </div>
                </div>
              </button>
            </article>
          ))}
        </div>
      )}

      {selected ? (
        <DetailDrawer
          preset={selected}
          modsByUgcId={modsByUgcId}
          onClose={closeDrawer}
          onOpenMissingForPreset={onOpenMissingForPreset}
        />
      ) : null}
    </div>
  );
}
