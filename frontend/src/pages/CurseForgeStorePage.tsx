import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  HelpCircle,
  ImageOff,
  KeyRound,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as api from '../api';
import type {
  CurseForgeCategory,
  CurseForgeModDetail,
  CurseForgeModFile,
  CurseForgeStoreMod,
  NavTab,
  ScanSnapshot,
} from '../types';

const OFFICIAL_FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'mod', label: '模组' },
  { key: 'script mod', label: '脚本模组' },
  { key: 'create a zoi', label: '捏人' },
  { key: 'build mode', label: '建造模式' },
] as const;

type OfficialFilterKey = (typeof OFFICIAL_FILTERS)[number]['key'];

const SORT_OPTIONS = [
  { field: 1, label: '相关度' },
  { field: 2, label: '热度优先' },
  { field: 3, label: '最近更新' },
  { field: 11, label: '最新发布' },
  { field: 6, label: '总下载量' },
] as const;

const PAGE_SIZE = 20;

interface CurseForgeStorePageProps {
  snapshot: ScanSnapshot;
  apiKeyConfigured: boolean;
  busyAction: string | null;
  onInstallStoreMod: (mod: CurseForgeStoreMod, fileId?: number | null) => Promise<void>;
  onOpenWebStoreMod: (mod: CurseForgeStoreMod) => Promise<void>;
  onNavigate: (tab: NavTab) => void;
}

function formatDownloads(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`;
  return String(count || 0);
}

function formatDateShort(iso?: string | null): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso.slice(0, 10);
  const diffDays = Math.floor((Date.now() - ts) / 86_400_000);
  if (diffDays <= 0) return '今天';
  if (diffDays === 1) return '昨天';
  if (diffDays < 30) return `${diffDays} 天前`;
  return new Date(ts).toISOString().slice(0, 10);
}

function formatBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 兼容后端 `file_length` 与潜在 `file_size` 两种字段命名。 */
function getFileBytes(file: CurseForgeModFile): number | null {
  const bytes = (file as { file_size?: number | null }).file_size ?? file.file_length;
  return typeof bytes === 'number' ? bytes : null;
}

/**
 * Windows 优先的默认文件选择：先找名称含 win/windows 且不含 mac 的文件，
 * 其次找任何非 mac 文件，最后回退到列表第一个文件。
 */
function pickPreferredFileId(files: CurseForgeModFile[]): number | null {
  const MAC_RE = /\bmac|macos|osx|darwin\b/i;
  const WIN_RE = /\bwin|windows\b/i;
  const label = (f: CurseForgeModFile) => `${f.file_name} ${f.display_name}`;
  const windowsFile = files.find((f) => WIN_RE.test(label(f)) && !MAC_RE.test(label(f)));
  if (windowsFile) return windowsFile.file_id;
  const nonMacFile = files.find((f) => !MAC_RE.test(label(f)));
  if (nonMacFile) return nonMacFile.file_id;
  return files[0]?.file_id ?? null;
}

function stripHtml(html: string): string {
  if (!html) return '';
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function matchCategory(
  categories: CurseForgeCategory[],
  key: OfficialFilterKey,
): { category_id?: number; class_id?: number } {
  if (key === 'all') return {};
  const normalized = key.toLowerCase();
  const slugKey = normalized.replace(/\s+/g, '-');
  const exact = categories.find(
    (c) =>
      c.name.trim().toLowerCase() === normalized ||
      c.slug.trim().toLowerCase() === slugKey ||
      c.slug.trim().toLowerCase() === `${slugKey}s`,
  );
  const fuzzy =
    exact ??
    categories.find(
      (c) =>
        c.name.trim().toLowerCase().includes(normalized) ||
        c.slug.trim().toLowerCase().includes(slugKey),
    );
  if (!fuzzy) return {};
  return fuzzy.is_class ? { class_id: fuzzy.id } : { category_id: fuzzy.id };
}

interface StoreModCardProps {
  mod: CurseForgeStoreMod;
  busyAction: string | null;
  onOpenDetail: (mod: CurseForgeStoreMod) => void;
  onInstallStoreMod: (mod: CurseForgeStoreMod, fileId?: number | null) => Promise<void>;
  onOpenWebStoreMod: (mod: CurseForgeStoreMod) => Promise<void>;
}

/**
 * CurseForge 模组卡片（横向推荐架与主网格共用）。
 * 以垂直中心为锚点向外放大，悬浮时封面收窄并原地展开简介/更新时间与快捷操作。
 */
function StoreModCard({
  mod,
  busyAction,
  onOpenDetail,
  onInstallStoreMod,
  onOpenWebStoreMod,
}: StoreModCardProps) {
  const canDirect = mod.allow_mod_distribution !== false;
  return (
    <div className="store-card relative h-[258px] group hover:z-30">
      {/* 以垂直中心为锚点向外放大，悬浮不推动周围卡片 */}
      <div
        onClick={() => onOpenDetail(mod)}
        className="absolute inset-x-0 top-1/2 -translate-y-1/2 rounded-xl bg-white overflow-hidden flex flex-col cursor-pointer transition-all duration-200 ease-out border border-zinc-200/90 hover:border-zinc-300 group-hover:scale-[1.10] group-hover:border-zinc-300"
      >
        {/* 卡片封面：左上角不放本地状态角标；悬浮时纵向收窄 */}
        <div className="w-full h-[158px] group-hover:h-[104px] bg-zinc-100 overflow-hidden transition-[height] duration-200 ease-out shrink-0">
          {mod.thumbnail_url ? (
            <img
              src={mod.thumbnail_url}
              alt={mod.name}
              loading="lazy"
              className="w-full h-full object-cover object-center"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-zinc-400">
              <ImageOff className="w-6 h-6" />
            </div>
          )}
        </div>

        <div className="p-2.5 flex flex-col gap-1">
          <h3 className="text-[13px] font-semibold text-zinc-900 leading-snug truncate group-hover:whitespace-normal group-hover:line-clamp-2">
            {mod.name}
          </h3>
          <p className="text-[11px] text-zinc-500 truncate">By {mod.author || '未知作者'}</p>

          {/* 悬浮展开：简介与更新时间 */}
          <div className="grid grid-rows-[0fr] opacity-0 group-hover:grid-rows-[1fr] group-hover:opacity-100 transition-all duration-200 ease-out">
            <div className="overflow-hidden">
              <p className="text-[11px] text-zinc-500 line-clamp-2 leading-relaxed pt-1">
                {mod.summary || '点击查看模组详情与历史版本'}
              </p>
              <div className="flex items-center gap-1 text-[10px] text-zinc-400 pt-1.5 tabular-nums">
                <Clock className="w-3 h-3" />
                {formatDateShort(mod.date_modified) || '近期更新'}
              </div>
            </div>
          </div>

          {/* 下载量与主分类 */}
          <div className="flex items-center justify-between gap-1.5 pt-1 text-[11px] text-zinc-500 tabular-nums">
            <span className="inline-flex items-center gap-1 shrink-0">
              <Download className="w-3 h-3 text-zinc-400" />
              {formatDownloads(mod.download_count)}
            </span>
            {mod.primary_category && (
              <span className="px-1.5 py-0.5 rounded border border-zinc-200/90 text-[10px] text-zinc-600 truncate max-w-[100px]">
                {mod.primary_category}
              </span>
            )}
          </div>

          {/* 悬浮展开：快捷操作 */}
          <div className="grid grid-rows-[0fr] opacity-0 group-hover:grid-rows-[1fr] group-hover:opacity-100 transition-all duration-200 ease-out">
            <div className="overflow-hidden pt-0 group-hover:pt-2">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={(e) => {
                  e.stopPropagation();
                  if (canDirect) {
                    void onInstallStoreMod(mod);
                  } else {
                    void onOpenWebStoreMod(mod);
                  }
                }}
                className={`w-full h-7 rounded-full text-[11px] font-medium transition-colors disabled:opacity-50 ${
                  canDirect
                    ? 'bg-zinc-900 text-white hover:bg-zinc-800'
                    : 'bg-white border border-zinc-200/90 text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900'
                }`}
              >
                {canDirect ? '一键安装' : '前往网页下载'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

const SHELF_SCROLL_STEP = 640;

/** 横向推荐架：左侧标题 + 右侧滚动/查看全部按钮，卡片横向滚动且悬浮放大不被纵向裁切。 */
function RecommendationShelf({
  title,
  subtitle,
  items,
  busyAction,
  onViewAll,
  onOpenDetail,
  onInstallStoreMod,
  onOpenWebStoreMod,
}: {
  title: string;
  subtitle: string;
  items: CurseForgeStoreMod[];
  busyAction: string | null;
  onViewAll: () => void;
  onOpenDetail: (mod: CurseForgeStoreMod) => void;
  onInstallStoreMod: (mod: CurseForgeStoreMod, fileId?: number | null) => Promise<void>;
  onOpenWebStoreMod: (mod: CurseForgeStoreMod) => Promise<void>;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const scrollBy = (delta: number) => {
    trackRef.current?.scrollBy({ left: delta, behavior: 'smooth' });
  };

  return (
    <section className="relative flex flex-col gap-1 has-[.store-card:hover]:z-30">
      <div className="relative z-20 flex items-center justify-between gap-3 px-0.5">
        <div className="flex items-baseline gap-2 min-w-0">
          <h3 className="text-[14px] font-semibold text-zinc-900">{title}</h3>
          <span className="text-[11px] text-zinc-400">{subtitle}</span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => scrollBy(-SHELF_SCROLL_STEP)}
            className="w-7 h-7 rounded-full border border-zinc-200/90 bg-white text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 flex items-center justify-center transition-colors"
            aria-label={`向左滚动${title}`}
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => scrollBy(SHELF_SCROLL_STEP)}
            className="w-7 h-7 rounded-full border border-zinc-200/90 bg-white text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 flex items-center justify-center transition-colors"
            aria-label={`向右滚动${title}`}
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onViewAll}
            className="h-7 px-3 rounded-full bg-zinc-100 hover:bg-zinc-200/70 text-zinc-700 text-[11px] font-medium inline-flex items-center gap-1 transition-colors"
          >
            <span>查看全部</span>
            <ArrowRight className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* py-11 提供悬浮放大的纵向余量；平时 z-10 低于标题行 z-20 保证按钮可点，悬浮卡片时提升至 z-30 完整遮住上下方标题文字 */}
      <div
        ref={trackRef}
        className="relative z-10 has-[.store-card:hover]:z-30 flex items-center gap-4 overflow-x-auto scroll-smooth py-11 -mt-7 -mb-8 px-4 -mx-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {items.map((mod) => (
          <div key={mod.ugc_id} className="w-[196px] shrink-0">
            <StoreModCard
              mod={mod}
              busyAction={busyAction}
              onOpenDetail={onOpenDetail}
              onInstallStoreMod={onInstallStoreMod}
              onOpenWebStoreMod={onOpenWebStoreMod}
            />
          </div>
        ))}
      </div>
    </section>
  );
}

/** 推荐架加载中的骨架占位，尺寸与真实卡片一致以避免布局跳动。 */
function ShelfSkeleton() {
  return (
    <section className="flex flex-col gap-1" aria-hidden="true">
      <div className="flex items-center justify-between gap-3 px-0.5">
        <div className="flex items-baseline gap-2">
          <div className="h-4 w-20 rounded-full bg-zinc-100 animate-pulse" />
          <div className="h-3 w-14 rounded-full bg-zinc-100/80 animate-pulse" />
        </div>
        <div className="flex items-center gap-1.5">
          <div className="w-7 h-7 rounded-full bg-zinc-100 animate-pulse" />
          <div className="w-7 h-7 rounded-full bg-zinc-100 animate-pulse" />
          <div className="h-7 w-[72px] rounded-full bg-zinc-100 animate-pulse" />
        </div>
      </div>
      <div className="flex items-center gap-4 overflow-hidden py-12 -my-10 px-4 -mx-4">
        {Array.from({ length: 6 }, (_, idx) => (
          <div key={idx} className="w-[196px] shrink-0">
            <div className="h-[258px] rounded-xl border border-zinc-200/70 overflow-hidden flex flex-col">
              <div className="h-[158px] bg-zinc-100 animate-pulse shrink-0" />
              <div className="p-2.5 flex flex-col gap-2">
                <div className="h-3 w-4/5 rounded-full bg-zinc-100 animate-pulse" />
                <div className="h-2.5 w-1/2 rounded-full bg-zinc-100/80 animate-pulse" />
                <div className="h-2.5 w-2/3 rounded-full bg-zinc-100/60 animate-pulse" />
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function CurseForgeStorePage({
  snapshot,
  apiKeyConfigured,
  busyAction,
  onInstallStoreMod,
  onOpenWebStoreMod,
  onNavigate,
}: CurseForgeStorePageProps) {
  const [categories, setCategories] = useState<CurseForgeCategory[]>([]);
  const [activeFilter, setActiveFilter] = useState<OfficialFilterKey>('all');
  const [sortField, setSortField] = useState<number>(2);
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [pageIndex, setPageIndex] = useState(0);

  const [items, setItems] = useState<CurseForgeStoreMod[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedMod, setSelectedMod] = useState<CurseForgeStoreMod | null>(null);
  const [detail, setDetail] = useState<CurseForgeModDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [selectedFileId, setSelectedFileId] = useState<number | null>(null);

  // 首页横向推荐架（最新捏人 / 热门建造），仅在默认发现页展示
  const [cazShelf, setCazShelf] = useState<CurseForgeStoreMod[]>([]);
  const [buildShelf, setBuildShelf] = useState<CurseForgeStoreMod[]>([]);
  const [shelvesLoading, setShelvesLoading] = useState(false);

  const closeDrawer = useCallback(() => {
    setSelectedMod(null);
    setDetail(null);
  }, []);

  const localModByUgc = useMemo(() => {
    const map = new Map<number, (typeof snapshot.mods)[number]>();
    for (const m of snapshot.mods) {
      if (m.ugc_id !== null) map.set(m.ugc_id, m);
    }
    return map;
  }, [snapshot.mods]);

  useEffect(() => {
    if (!apiKeyConfigured) return;
    let cancelled = false;
    api
      .getCurseForgeCategories()
      .then((res) => {
        if (!cancelled && res.categories) {
          setCategories(res.categories);
        }
      })
      .catch(() => {
        /* 分类拉取失败时仍保留默认全部浏览 */
      });
    return () => {
      cancelled = true;
    };
  }, [apiKeyConfigured]);

  // 并行拉取两个推荐架；已缓存则不重复请求（后端另有 6 分钟 TTL 缓存）
  useEffect(() => {
    if (!apiKeyConfigured || categories.length === 0) return;
    if (cazShelf.length > 0 && buildShelf.length > 0) return;
    let cancelled = false;
    setShelvesLoading(true);
    Promise.all([
      api.searchCurseForgeMods({
        ...matchCategory(categories, 'create a zoi'),
        sort_field: 11,
        sort_order: 'desc',
        index: 0,
        page_size: 12,
      }),
      api.searchCurseForgeMods({
        ...matchCategory(categories, 'build mode'),
        sort_field: 2,
        sort_order: 'desc',
        index: 0,
        page_size: 12,
      }),
    ])
      .then(([cazRes, buildRes]) => {
        if (cancelled) return;
        if (!cazRes.error) setCazShelf(cazRes.items);
        if (!buildRes.error) setBuildShelf(buildRes.items);
      })
      .catch(() => {
        /* 推荐架失败时静默隐藏，不影响主网格 */
      })
      .finally(() => {
        if (!cancelled) setShelvesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [apiKeyConfigured, categories, cazShelf.length, buildShelf.length]);

  const loadMods = useCallback(async () => {
    if (!apiKeyConfigured) {
      setItems([]);
      setTotalCount(0);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const filterParams = matchCategory(categories, activeFilter);
      const res = await api.searchCurseForgeMods({
        search_filter: appliedSearch,
        ...filterParams,
        sort_field: sortField,
        sort_order: 'desc',
        index: pageIndex * PAGE_SIZE,
        page_size: PAGE_SIZE,
      });
      if (res.error) {
        setError(res.error);
        setItems([]);
        setTotalCount(0);
      } else {
        setItems(res.items);
        setTotalCount(res.total_count);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载 CurseForge 模组列表失败');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [apiKeyConfigured, categories, activeFilter, appliedSearch, sortField, pageIndex]);

  useEffect(() => {
    void loadMods();
  }, [loadMods]);

  const openDetail = async (mod: CurseForgeStoreMod) => {
    setSelectedMod(mod);
    setDetail(null);
    setSelectedFileId(mod.latest_file_id);
    setDetailLoading(true);
    try {
      const res = await api.getCurseForgeModDetail(mod.ugc_id);
      setDetail(res);
      const preferredFileId = pickPreferredFileId(res.files);
      if (preferredFileId !== null) {
        setSelectedFileId(preferredFileId);
      }
    } catch {
      /* 使用基础卡片信息降级展示 */
    } finally {
      setDetailLoading(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  /** 推荐架「查看全部」：切到对应分类与排序，并回到第一页。 */
  const viewAllInShelf = (filter: OfficialFilterKey, field: number) => {
    setActiveFilter(filter);
    setSortField(field);
    setPageIndex(0);
  };

  if (!apiKeyConfigured) {
    return (
      <div className="px-8 py-14 flex items-center justify-center">
        <div className="max-w-md w-full bg-white border border-zinc-200/90 rounded-2xl p-6 text-center space-y-4">
          <div className="w-11 h-11 rounded-xl bg-zinc-100 flex items-center justify-center mx-auto text-zinc-700">
            <KeyRound className="w-5 h-5" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-[16px] font-semibold text-zinc-900">尚未配置 CurseForge API Key</h2>
            <p className="text-[13px] text-zinc-500 leading-relaxed">
              配置 CurseForge 官方 API Key 后，即可在此直接搜索、筛选分类、查看详情并一键下载安装模组至安全库。
            </p>
          </div>
          <div className="flex items-center justify-center gap-2.5 flex-wrap">
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="h-9 px-5 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white text-[13px] font-medium transition-colors"
            >
              前往设置配置 API Key
            </button>
            <a
              href="https://console.curseforge.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="h-9 px-4 rounded-full bg-white border border-zinc-200/90 hover:bg-zinc-100 text-zinc-700 hover:text-zinc-900 text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors"
            >
              <span>免费获取 API Key</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </div>
    );
  }

  const activeMod = detail?.mod ?? selectedMod;
  const activeFiles = detail?.files ?? [];
  const activeDescription = detail?.description_html
    ? stripHtml(detail.description_html)
    : activeMod?.summary ?? '';
  const activeDeps =
    activeFiles.find((f) => f.file_id === selectedFileId)?.dependencies ??
    activeMod?.dependencies ??
    [];

  // 仅在默认发现首页展示横向推荐架；搜索/分类/排序/翻页后只看干净网格
  const showShelves = activeFilter === 'all' && !appliedSearch && pageIndex === 0 && sortField === 2;
  const shelfLoadingVisible =
    shelvesLoading && (cazShelf.length === 0 || buildShelf.length === 0);
  const hasShelves = cazShelf.length > 0 || buildShelf.length > 0;
  const showShelfSkeleton = showShelves && shelfLoadingVisible && !hasShelves;

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* 顶部筛选与搜索工具栏 */}
      <div className="relative z-30 px-8 py-4 border-b border-zinc-200/90 flex flex-col gap-3 shrink-0 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-4">
          {/* 搜索框 */}
          <form
            className="relative w-full sm:w-96"
            onSubmit={(e) => {
              e.preventDefault();
              setPageIndex(0);
              setAppliedSearch(searchInput.trim());
            }}
          >
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="搜索 CurseForge 模组名称或关键词（回车搜索）..."
              className="w-full h-8 pl-9 pr-16 rounded-xl bg-white border border-zinc-200/90 text-[13px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 transition-colors"
            />
            <button
              type="submit"
              className="absolute right-1 top-1/2 -translate-y-1/2 h-6 px-2.5 rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-[11px] font-medium transition-colors"
            >
              搜索
            </button>
          </form>

          {/* 排序与分页 */}
          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex items-center gap-1 bg-zinc-100 p-0.5 rounded-full">
              {SORT_OPTIONS.map((opt) => (
                <button
                  key={opt.field}
                  type="button"
                  onClick={() => {
                    setSortField(opt.field);
                    setPageIndex(0);
                  }}
                  className={`px-3 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition-colors ${
                    sortField === opt.field
                      ? 'bg-white text-zinc-900 shadow-xs'
                      : 'text-zinc-500 hover:text-zinc-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="h-4 w-px bg-zinc-200 hidden sm:block" />

            <div className="flex items-center gap-2 text-[11px] text-zinc-500 tabular-nums">
              <span>
                第 {pageIndex + 1} / {totalPages} 页
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={pageIndex === 0 || loading}
                  onClick={() => setPageIndex((p) => Math.max(0, p - 1))}
                  className="w-6 h-6 rounded-full border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed"
                  aria-label="上一页"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={pageIndex + 1 >= totalPages || loading}
                  onClick={() => setPageIndex((p) => p + 1)}
                  className="w-6 h-6 rounded-full border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed"
                  aria-label="下一页"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* 分类胶囊（API 仍按官网 key 匹配：all / mod / script mod / create a zoi / build mode） */}
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[11px] text-zinc-400 mr-1">分类</span>
          {OFFICIAL_FILTERS.map((f) => {
            const active = activeFilter === f.key;
            return (
              <button
                key={f.key}
                type="button"
                onClick={() => {
                  setActiveFilter(f.key);
                  setPageIndex(0);
                }}
                className={`h-7 px-3.5 rounded-full text-[12px] font-medium transition-colors ${
                  active
                    ? 'bg-zinc-900 text-white'
                    : 'bg-zinc-100 text-zinc-600 hover:text-zinc-900 hover:bg-zinc-200/70'
                }`}
              >
                {f.label}
              </button>
            );
          })}

          {/* 分类筛选说明问号悬浮卡 */}
          <div className="relative group inline-flex items-center ml-0.5">
            <button
              type="button"
              aria-label="查看分类筛选说明"
              className="w-6 h-6 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 transition-colors"
            >
              <HelpCircle className="w-4 h-4" />
            </button>
            <div className="pointer-events-none opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 group-focus-within:opacity-100 group-focus-within:translate-y-0 transition-all duration-150 absolute left-1/2 -translate-x-1/2 top-full mt-2 z-40 w-[360px] rounded-xl bg-white border border-zinc-200/90 shadow-lg p-3.5 text-[12px] text-zinc-600 space-y-2.5">
              <div className="font-semibold text-zinc-900">分类筛选说明（对应 CurseForge 官方分类）</div>
              <div className="space-y-2 leading-relaxed">
                <div className="flex items-start gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 mt-1.5 shrink-0" />
                  <div>
                    <span className="font-medium text-zinc-900">模组（Mod）：</span>
                    常规玩法与内容扩展，涵盖玩法调整、汉化翻译、音效、载具与动作动画。
                  </div>
                </div>
                <div className="flex items-start gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 mt-1.5 shrink-0" />
                  <div>
                    <span className="font-medium text-zinc-900">脚本模组（Script Mod）：</span>
                    含脚本逻辑的深度功能或自定义界面（UI）模组，部分依赖前置框架且更易受游戏版本更新影响。
                  </div>
                </div>
                <div className="flex items-start gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 mt-1.5 shrink-0" />
                  <div>
                    <span className="font-medium text-zinc-900">捏人（Create a Zoi）：</span>
                    角色外观资产，包含发型、服装、配饰、妆容、眉眼毛发、纹身及角色/捏脸预设。
                  </div>
                </div>
                <div className="flex items-start gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 mt-1.5 shrink-0" />
                  <div>
                    <span className="font-medium text-zinc-900">建造模式（Build Mode）：</span>
                    建筑与家居物件，涵盖房屋结构、各房间家具摆件、户外装饰及地产/房间预设。
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 主体：4–5 列卡片网格；详情以浮层滑出，永不挤压网格 */}
      <div className="relative z-10 flex-1 overflow-y-auto p-6">
        {error && (
          <div className="mb-4 px-4 py-3 rounded-xl bg-rose-50 border border-rose-200/70 text-[12px] text-rose-700 flex items-center justify-between gap-3">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void loadMods()}
              className="h-7 px-3 rounded-full bg-white border border-rose-200 text-rose-700 text-[11px] font-medium hover:bg-rose-50"
            >
              重试
            </button>
          </div>
        )}

        {loading ? (
          <div className="py-20 flex flex-col items-center justify-center gap-2 text-zinc-400">
            <Loader2 className="w-5 h-5 animate-spin" />
            <span className="text-[13px]">正在加载 CurseForge 模组...</span>
          </div>
        ) : items.length === 0 ? (
          <div className="py-20 text-center text-[13px] text-zinc-400">
            未找到匹配的 CurseForge 模组，请尝试调整关键词或切换分类。
          </div>
        ) : (
          <>
            {/* 默认发现页：两条横向推荐架 + 「全部热门模组」分区标题 */}
            {showShelves && showShelfSkeleton && <ShelfSkeleton />}
            {showShelves && cazShelf.length > 0 && (
              <RecommendationShelf
                title="最新捏人"
                subtitle="最新发布"
                items={cazShelf}
                busyAction={busyAction}
                onViewAll={() => viewAllInShelf('create a zoi', 11)}
                onOpenDetail={(mod) => void openDetail(mod)}
                onInstallStoreMod={onInstallStoreMod}
                onOpenWebStoreMod={onOpenWebStoreMod}
              />
            )}
            {showShelves && buildShelf.length > 0 && (
              <RecommendationShelf
                title="热门建造"
                subtitle="热度精选"
                items={buildShelf}
                busyAction={busyAction}
                onViewAll={() => viewAllInShelf('build mode', 2)}
                onOpenDetail={(mod) => void openDetail(mod)}
                onInstallStoreMod={onInstallStoreMod}
                onOpenWebStoreMod={onOpenWebStoreMod}
              />
            )}
            {showShelves && (hasShelves || shelfLoadingVisible) && (
              <div className="flex items-center justify-between pt-2 pb-1">
                <h3 className="text-[14px] font-semibold text-zinc-900">全部热门模组</h3>
                <span className="text-[11px] text-zinc-400 tabular-nums">
                  共 {totalCount.toLocaleString()} 项
                </span>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-4 pt-3 pb-10">
              {items.map((mod) => (
                <StoreModCard
                  key={mod.ugc_id}
                  mod={mod}
                  busyAction={busyAction}
                  onOpenDetail={(m) => void openDetail(m)}
                  onInstallStoreMod={onInstallStoreMod}
                  onOpenWebStoreMod={onOpenWebStoreMod}
                />
              ))}
            </div>
          </>
        )}
      </div>

      {/* 浮层滑出详情抽屉（覆盖在内容之上，不挤压网格） */}
      {activeMod && (
        <>
          <div
            className="fixed inset-0 z-40 bg-zinc-900/20 backdrop-blur-[1px]"
            onClick={closeDrawer}
          />
          <aside className="fixed right-0 top-0 bottom-0 z-50 w-[540px] max-w-[92vw] bg-white border-l border-zinc-200/90 shadow-2xl flex flex-col overflow-y-auto p-6 gap-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-[18px] font-semibold text-zinc-900 leading-snug">
                  {activeMod.name}
                </h2>
                <p className="text-[12px] text-zinc-500 mt-1 tabular-nums">
                  {activeMod.author || '未知作者'}
                  {activeMod.date_modified ? ` · 更新于 ${formatDateShort(activeMod.date_modified)}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={closeDrawer}
                className="w-7 h-7 rounded-full hover:bg-zinc-100 text-zinc-400 hover:text-zinc-900 flex items-center justify-center shrink-0 transition-colors"
                aria-label="关闭详情"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-col gap-3">
              <div className="aspect-video rounded-xl overflow-hidden border border-zinc-200/80 bg-zinc-100">
                {detail?.screenshots[0] || activeMod.thumbnail_url ? (
                  <img
                    src={detail?.screenshots[0] || activeMod.thumbnail_url || ''}
                    alt={activeMod.name}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-zinc-400 text-[12px]">
                    暂无预览图
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {activeMod.categories.slice(0, 3).map((cat) => (
                  <span
                    key={cat}
                    className="px-2.5 py-0.5 rounded-full bg-zinc-100 text-zinc-600 text-[11px] font-medium"
                  >
                    {cat}
                  </span>
                ))}
                <span className="px-2.5 py-0.5 rounded-full bg-zinc-100 text-zinc-600 text-[11px] font-medium">
                  {activeMod.allow_mod_distribution === false ? '禁直链（需网页）' : '支持直链'}
                </span>
                {activeMod.game_versions[0] && (
                  <span className="px-2.5 py-0.5 rounded-full bg-zinc-100 text-zinc-600 text-[11px] font-medium tabular-nums">
                    {activeMod.game_versions[0]}
                  </span>
                )}
              </div>
            </div>

            {/* 版本下拉与安装主按钮 */}
            <div className="flex flex-col gap-2.5">
              {activeFiles.length > 0 && (
                <select
                  value={selectedFileId ?? ''}
                  onChange={(e) => setSelectedFileId(Number(e.target.value) || null)}
                  className="w-full h-8 px-3 rounded-xl border border-zinc-200/90 bg-white text-[12px] text-zinc-900 focus:outline-none focus:border-zinc-900"
                >
                  {activeFiles.map((f, idx) => {
                    const sizeText = formatBytes(getFileBytes(f));
                    const dateText = f.file_date ? formatDateShort(f.file_date) : '';
                    return (
                      <option key={f.file_id} value={f.file_id}>
                        {`${f.display_name || f.file_name}${sizeText ? ' · ' + sizeText : ''}${dateText ? ' · ' + dateText : ''}${idx === 0 ? ' (最新)' : ''}`}
                      </option>
                    );
                  })}
                </select>
              )}

              {activeMod.allow_mod_distribution !== false ? (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void onInstallStoreMod(activeMod, selectedFileId)}
                  className="w-full h-9 rounded-full bg-zinc-900 text-white hover:bg-zinc-800 text-[12px] font-medium flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  <Download className="w-4 h-4" />
                  <span>一键安装并备份至安全库</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void onOpenWebStoreMod(activeMod)}
                  className="w-full h-9 rounded-full bg-white border border-zinc-300 text-zinc-900 hover:bg-zinc-100 text-[12px] font-medium flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  <ExternalLink className="w-4 h-4" />
                  <span>打开网页并登记下载监听</span>
                </button>
              )}
            </div>

            {/* 前置子依赖 */}
            {activeDeps.length > 0 && (
              <div className="flex flex-col gap-2">
                <div className="text-[12px] font-semibold text-zinc-900 tabular-nums">
                  前置子依赖 ({activeDeps.length})
                </div>
                <div className="rounded-xl border border-zinc-200/90 divide-y divide-zinc-100">
                  {activeDeps.map((depId) => {
                    const local = localModByUgc.get(depId);
                    const installed = local && local.presence !== 'missing';
                    return (
                      <div
                        key={depId}
                        className="px-3 py-2.5 flex items-center justify-between gap-2 text-[12px]"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              installed ? 'bg-emerald-500' : 'bg-rose-500'
                            }`}
                          />
                          <span className="text-zinc-900 truncate">
                            {local?.name ?? `CurseForge Mod #${depId}`}
                          </span>
                        </div>
                        <span
                          className={`text-[11px] shrink-0 font-medium ${
                            installed ? 'text-emerald-700' : 'text-rose-600'
                          }`}
                        >
                          {installed ? '已在安全库' : '缺失'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 简介与元信息 */}
            <div className="flex flex-col gap-3 pt-3 border-t border-zinc-100 mt-auto">
              {detailLoading ? (
                <div className="flex items-center gap-2 text-[12px] text-zinc-400">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>正在加载模组详情与历史版本...</span>
                </div>
              ) : (
                <p className="text-[12px] text-zinc-600 leading-relaxed whitespace-pre-line line-clamp-10">
                  {activeDescription || '暂无模组简介。'}
                </p>
              )}
              <div className="flex items-center justify-between text-[11px] text-zinc-400 tabular-nums">
                <span>
                  {formatBytes(activeMod.latest_file_size)
                    ? `${formatBytes(activeMod.latest_file_size)} · `
                    : ''}
                  ugc_id: {activeMod.ugc_id}
                </span>
                {activeMod.website_url && (
                  <a
                    href={activeMod.website_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-zinc-600 hover:text-zinc-900 inline-flex items-center gap-1"
                  >
                    <span>在官网查看</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>
          </aside>
        </>
      )}
    </div>
  );
}
