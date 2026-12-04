import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  ImageOff,
  KeyRound,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import * as api from '../api';
import type {
  CurseForgeCategory,
  CurseForgeModDetail,
  CurseForgeStoreMod,
  NavTab,
  ScanSnapshot,
} from '../types';

const OFFICIAL_FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'mod', label: 'Mod' },
  { key: 'script mod', label: 'Script Mod' },
  { key: 'create a zoi', label: 'Create A Zoi' },
  { key: 'build mode', label: 'Build Mode' },
] as const;

type OfficialFilterKey = (typeof OFFICIAL_FILTERS)[number]['key'];

const SORT_OPTIONS = [
  { field: 2, label: '热度优先' },
  { field: 6, label: '下载量' },
  { field: 3, label: '最新更新' },
] as const;

const PAGE_SIZE = 18;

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
      if (res.files.length > 0) {
        setSelectedFileId(res.files[0].file_id);
      }
    } catch {
      /* 使用基础卡片信息降级展示 */
    } finally {
      setDetailLoading(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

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
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="h-9 px-5 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white text-[13px] font-medium transition-colors"
          >
            前往设置配置 API Key
          </button>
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

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* 顶部筛选与搜索工具栏 */}
      <div className="px-8 py-4 border-b border-zinc-200/90 flex flex-col gap-3 shrink-0 bg-white">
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
                  className={`px-3 py-1 rounded-full text-[11px] font-medium transition-colors ${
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

        {/* Browse by 官方分类胶囊（严格对齐官网：All / Mod / Script Mod / Create A Zoi / Build Mode） */}
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[11px] text-zinc-400 mr-1">Browse by</span>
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
        </div>
      </div>

      {/* 主体分栏：左侧 3 列网格 + 右侧 380px 详情抽屉 */}
      <div className="flex-1 flex overflow-hidden">
        <div className="flex-1 overflow-y-auto p-6">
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
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
              {items.map((mod) => {
                const isSelected = selectedMod?.ugc_id === mod.ugc_id;
                const canDirect = mod.allow_mod_distribution !== false;
                return (
                  <div
                    key={mod.ugc_id}
                    onClick={() => void openDetail(mod)}
                    className={`rounded-xl bg-white overflow-hidden flex flex-col transition-all duration-150 cursor-pointer ${
                      isSelected
                        ? 'border border-zinc-900 ring-1 ring-zinc-900'
                        : 'border border-zinc-200/90 hover:border-zinc-400'
                    }`}
                  >
                    {/* 卡片封面：遵循首版规格，左上角不放本地状态角标 */}
                    <div className="aspect-video bg-zinc-100 overflow-hidden">
                      {mod.thumbnail_url ? (
                        <img
                          src={mod.thumbnail_url}
                          alt={mod.name}
                          loading="lazy"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-zinc-400">
                          <ImageOff className="w-6 h-6" />
                        </div>
                      )}
                    </div>

                    <div className="p-3.5 flex flex-col gap-2.5 flex-1 justify-between">
                      <div>
                        <h3 className="text-[14px] font-semibold text-zinc-900 truncate">
                          {mod.name}
                        </h3>
                        <p className="text-[12px] text-zinc-500 truncate mt-0.5 tabular-nums">
                          {mod.author || '未知作者'}
                          {' · '}
                          {formatDownloads(mod.download_count)}
                          {mod.primary_category ? ` · ${mod.primary_category}` : ''}
                          {mod.date_modified ? ` · ${formatDateShort(mod.date_modified)}` : ''}
                        </p>
                      </div>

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
                        className={`w-full h-8 rounded-full text-[12px] font-medium transition-colors disabled:opacity-50 ${
                          canDirect
                            ? 'bg-zinc-900 text-white hover:bg-zinc-800'
                            : 'bg-white border border-zinc-200/90 text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900'
                        }`}
                      >
                        {canDirect ? '一键安装' : '前往网页下载'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 右侧详情抽屉 (~380px) */}
        {activeMod && (
          <aside className="w-[380px] shrink-0 bg-white border-l border-zinc-200/90 flex flex-col overflow-y-auto p-6 gap-5">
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
                onClick={() => {
                  setSelectedMod(null);
                  setDetail(null);
                }}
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
                  {activeFiles.map((f, idx) => (
                    <option key={f.file_id} value={f.file_id}>
                      {f.display_name || f.file_name}
                      {idx === 0 ? ' (最新)' : ''}
                    </option>
                  ))}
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
        )}
      </div>
    </div>
  );
}
