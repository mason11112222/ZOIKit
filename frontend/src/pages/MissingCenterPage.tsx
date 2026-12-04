import {
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  FolderSync,
  Package,
  Search,
  Upload,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type {
  DownloadStatusResponse,
  ModRecord,
  ScanSnapshot,
  WatcherStatus,
} from '../types';

type MissingFilter = 'all' | 'main' | 'preset' | 'direct' | 'web';

interface MissingCenterPageProps {
  snapshot: ScanSnapshot;
  downloadStatus: DownloadStatusResponse | null;
  watcherStatus: WatcherStatus | null;
  downloadConcurrency: number;
  busyAction: string | null;
  onStartDownloads: (modIds?: number[]) => Promise<void>;
  onToggleWatcher: (enabled: boolean) => Promise<void>;
  onScanWatcherNow: () => Promise<void>;
  onOpenWebAndHint: (mod: ModRecord) => Promise<void>;
  onUploadBindMod: (file: File, mod: ModRecord) => Promise<void>;
  onCopyText: (text: string, label: string) => void;
  onOpenPath: (path: string) => Promise<void>;
}

export function MissingCenterPage({
  snapshot,
  downloadStatus,
  watcherStatus,
  downloadConcurrency,
  busyAction,
  onStartDownloads,
  onToggleWatcher,
  onScanWatcherNow,
  onOpenWebAndHint,
  onUploadBindMod,
  onCopyText,
  onOpenPath,
}: MissingCenterPageProps) {
  const [filter, setFilter] = useState<MissingFilter>('all');
  const [search, setSearch] = useState('');
  const [uploadTarget, setUploadTarget] = useState<ModRecord | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const missingMods = useMemo(
    () => snapshot.mods.filter((m) => m.presence === 'missing' && m.ugc_id !== null),
    [snapshot.mods],
  );

  const counts = useMemo(() => {
    let main = 0;
    let preset = 0;
    let direct = 0;
    let web = 0;
    for (const m of missingMods) {
      if (m.in_main_save) main++;
      else if (m.preset_ref_count > 0) preset++;
      if (m.allow_mod_distribution === true && m.download_url) direct++;
      else web++;
    }
    return { all: missingMods.length, main, preset, direct, web };
  }, [missingMods]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return missingMods.filter((m) => {
      if (filter === 'main' && !m.in_main_save) return false;
      if (filter === 'preset' && !(!m.in_main_save && m.preset_ref_count > 0)) return false;
      if (filter === 'direct' && !(m.allow_mod_distribution === true && Boolean(m.download_url))) {
        return false;
      }
      if (filter === 'web' && m.allow_mod_distribution === true && Boolean(m.download_url)) {
        return false;
      }
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.author.toLowerCase().includes(q) ||
        String(m.ugc_id ?? '').includes(q) ||
        (m.project_name ?? '').toLowerCase().includes(q)
      );
    });
  }, [missingMods, filter, search]);

  const batch = downloadStatus?.batch ?? null;
  const itemStatusMap = useMemo(() => {
    const map = new Map<number, NonNullable<DownloadStatusResponse['batch']>['items'][number]>();
    if (batch) {
      for (const item of batch.items) {
        map.set(item.ugc_id, item);
      }
    }
    return map;
  }, [batch]);

  const activeHintUgcIds = useMemo(() => {
    const set = new Set<number>();
    for (const h of watcherStatus?.active_hints ?? []) {
      if (h.ugc_id !== null) set.add(h.ugc_id);
    }
    return set;
  }, [watcherStatus]);

  const overallPercent = useMemo(() => {
    if (!batch || batch.total === 0) return 0;
    return Math.round(((batch.completed + batch.failed + batch.skipped) / batch.total) * 100);
  }, [batch]);

  const currentLogItem = useMemo(() => {
    if (!batch) return null;
    return (
      batch.items.find((i) => i.status === 'ingesting' || i.status === 'downloading') ??
      batch.items.find((i) => i.status === 'completed') ??
      null
    );
  }, [batch]);

  const formatSource = (mod: ModRecord) => {
    const parts: string[] = [];
    if (mod.in_main_save) parts.push('主存档');
    else if (mod.save_refs.length > 0) parts.push(`${mod.save_refs.length} 存档`);
    if (mod.preset_ref_count > 0) parts.push(`${mod.preset_ref_count} 预设`);
    return parts.length > 0 ? parts.join(' + ') : '未引用';
  };

  return (
    <div className="px-8 py-6">
      <input
        ref={fileInputRef}
        type="file"
        accept=".zip,.pak"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file && uploadTarget) {
            void onUploadBindMod(file, uploadTarget);
          }
          e.target.value = '';
          setUploadTarget(null);
        }}
      />

      <div className="max-w-[1160px] mx-auto flex flex-col gap-5">
        {/* 顶部双列控制区 (左 7/12，右 5/12) */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* 左侧：直链多线程下载队列 */}
          <div className="lg:col-span-7 bg-white border border-zinc-200/90 rounded-xl p-4 flex flex-col justify-between gap-3.5">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2">
                <Download className="w-4 h-4 text-zinc-900" />
                <h2 className="text-[14px] font-semibold text-zinc-900">直链多线程下载队列</h2>
              </div>
              <button
                type="button"
                disabled={
                  busyAction !== null ||
                  Boolean(downloadStatus?.running) ||
                  counts.direct === 0
                }
                onClick={() => void onStartDownloads()}
                className="h-8 px-4 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white text-[12px] font-medium transition-colors disabled:opacity-50 tabular-nums"
              >
                {downloadStatus?.running
                  ? '队列下载中...'
                  : `一键下载全部直链项 (${counts.direct})`}
              </button>
            </div>

            <div className="flex flex-col gap-2">
              <div className="w-full h-1 rounded-full bg-zinc-100 overflow-hidden">
                <div
                  className="h-full bg-zinc-900 rounded-full transition-all duration-300"
                  style={{ width: `${overallPercent}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[12px] text-zinc-500 tabular-nums">
                {batch ? (
                  <span>
                    {batch.running ? '正在处理' : '最近批次'} {batch.completed} / {batch.total} · 跳过{' '}
                    {batch.skipped} · 失败 {batch.failed} · {overallPercent}%
                  </span>
                ) : (
                  <span>
                    就绪 · 共 {counts.direct} 项支持 CurseForge 直链自动下载并备份入安全库
                  </span>
                )}
                <span className="text-[11px] text-zinc-400">{downloadConcurrency} 线程并发</span>
              </div>
            </div>

            <div className="pt-2.5 border-t border-zinc-100 flex items-center gap-2 text-[12px] text-zinc-500 truncate">
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  downloadStatus?.running ? 'bg-emerald-500 animate-pulse' : 'bg-zinc-300'
                }`}
              />
              <span className="truncate">
                {currentLogItem
                  ? `${
                      currentLogItem.status === 'ingesting'
                        ? '正在解压备份至安全库：'
                        : currentLogItem.status === 'downloading'
                          ? '正在下载：'
                          : '最近入库：'
                    }${currentLogItem.name} (ugc_id: ${currentLogItem.ugc_id})`
                  : '下载完成后将自动解压、备份原件至安全库并防清空部署。'}
              </span>
            </div>
          </div>

          {/* 右侧：Downloads 目录自动监听 */}
          <div className="lg:col-span-5 bg-white border border-zinc-200/90 rounded-xl p-4 flex flex-col justify-between gap-3.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <FolderSync className="w-4 h-4 text-zinc-900" />
                <h2 className="text-[14px] font-semibold text-zinc-900">Downloads 目录自动监听</h2>
              </div>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void onToggleWatcher(!(watcherStatus?.running ?? false))}
                className={`flex items-center gap-2 px-3 py-1 rounded-full text-[11px] font-medium transition-colors ${
                  watcherStatus?.running
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-zinc-100 text-zinc-600 hover:text-zinc-900'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    watcherStatus?.running ? 'bg-emerald-500' : 'bg-zinc-400'
                  }`}
                />
                <span>{watcherStatus?.running ? '监听中' : '已暂停'}</span>
              </button>
            </div>

            <div className="h-[34px] px-3 rounded-lg bg-zinc-100 border border-zinc-200/80 flex items-center justify-between gap-2">
              <code className="font-mono text-[12px] text-zinc-800 truncate">
                {watcherStatus?.downloads_dir || '未配置 Downloads 目录'}
              </code>
              {watcherStatus?.downloads_dir && (
                <button
                  type="button"
                  onClick={() => void onOpenPath(watcherStatus.downloads_dir)}
                  className="text-zinc-400 hover:text-zinc-800 shrink-0"
                  title="打开目录"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span className="text-[12px] text-zinc-500 tabular-nums">
                待匹配提示队列：
                <strong className="font-semibold text-zinc-900">
                  {watcherStatus?.active_hints.length ?? 0} 项
                </strong>
                {watcherStatus && watcherStatus.ingested_count > 0
                  ? ` · 已入库 ${watcherStatus.ingested_count}`
                  : ''}
              </span>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void onScanWatcherNow()}
                className="h-8 px-3.5 rounded-full bg-white border border-zinc-200/90 text-zinc-800 hover:bg-zinc-100 text-[12px] font-medium transition-colors disabled:opacity-50"
              >
                手动扫描目录
              </button>
            </div>
          </div>
        </section>

        {/* 筛选胶囊、关键词搜索与排序说明 */}
        <section className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            {(
              [
                ['all', `全部缺失 ${counts.all}`],
                ['main', `主存档必需 ${counts.main}`],
                ['preset', `仅预设引用 ${counts.preset}`],
                ['direct', `支持直链 ${counts.direct}`],
                ['web', `禁直链需网页 ${counts.web}`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={`h-8 px-3.5 rounded-full text-[12px] font-medium transition-colors tabular-nums whitespace-nowrap shrink-0 ${
                  filter === id
                    ? 'bg-zinc-900 text-white'
                    : 'bg-zinc-100 text-zinc-600 hover:text-zinc-900 hover:bg-zinc-200/70'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-3 shrink-0 flex-wrap">
            <div className="relative w-64">
              <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜索缺失模组名称、作者或 ugc_id..."
                className="w-full h-8 pl-8 pr-3 rounded-xl bg-white border border-zinc-200/90 text-[12px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 transition-colors"
              />
            </div>
            <div className="text-[11px] text-zinc-400 whitespace-nowrap">
              默认排序：主存档必需优先 · 引用次数降序
            </div>
          </div>
        </section>

        {/* 缺失模组优先级数据表 */}
        <section className="bg-white border border-zinc-200/90 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left border-collapse">
              <thead>
                <tr className="border-b border-zinc-200/90 bg-[#FAFAFA] text-[12px] text-zinc-500 font-medium">
                  <th className="py-2.5 pl-4 pr-3 whitespace-nowrap">缩略图与模组名称 (ugc_id)</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">被引用来源</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">子依赖提示</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">下载通道</th>
                  <th className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">操作区</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 text-[13px]">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-12 text-center text-[13px] text-zinc-400">
                      {counts.all === 0
                        ? '恭喜，本地存档与 Canvas 预设所需的全部模组均已齐备！'
                        : '当前筛选条件下没有缺失模组。'}
                    </td>
                  </tr>
                ) : (
                  filtered.map((mod) => {
                    const ugcId = mod.ugc_id as number;
                    const canDirect =
                      mod.allow_mod_distribution === true && Boolean(mod.download_url);
                    const dlItem = itemStatusMap.get(ugcId);
                    const isHinted = activeHintUgcIds.has(ugcId);
                    const dlPct =
                      dlItem && dlItem.total_bytes && dlItem.total_bytes > 0
                        ? Math.min(
                            100,
                            Math.round((dlItem.bytes_downloaded / dlItem.total_bytes) * 100),
                          )
                        : null;

                    return (
                      <tr key={mod.key} className="hover:bg-[#FAFAFA] transition-colors">
                        <td className="py-3 pl-4 pr-3">
                          <div className="flex items-center gap-3 min-w-0">
                            {mod.thumbnail_url ? (
                              <img
                                src={mod.thumbnail_url}
                                alt={mod.name}
                                loading="lazy"
                                className="w-9 h-9 rounded-lg object-cover border border-zinc-200/80 shrink-0 bg-zinc-100"
                              />
                            ) : (
                              <div
                                className="w-9 h-9 rounded-lg bg-zinc-100 border border-zinc-200/70 flex items-center justify-center text-zinc-400 shrink-0"
                                title="暂无封面"
                              >
                                <Package className="w-4 h-4" />
                              </div>
                            )}
                            <div className="flex flex-col min-w-0">
                              <span className="font-medium text-zinc-900 truncate">{mod.name}</span>
                              <span className="text-[11px] text-zinc-400 font-mono tabular-nums truncate">
                                ugc_id: {ugcId}
                                {mod.author ? ` · ${mod.author}` : ''}
                              </span>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3 text-[12px] text-zinc-800 whitespace-nowrap">
                          {formatSource(mod)}
                        </td>
                        <td className="py-3 px-3 text-[12px] text-zinc-500 whitespace-nowrap">
                          {mod.cf_dependencies.length > 0
                            ? `含 ${mod.cf_dependencies.length} 项子依赖`
                            : '无子依赖'}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          {canDirect ? (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-medium whitespace-nowrap shrink-0">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                              支持直链
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 text-[11px] font-medium whitespace-nowrap shrink-0">
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                              {mod.allow_mod_distribution === false ? '禁直链' : '需网页获取'}
                            </span>
                          )}
                        </td>
                        <td className="py-3 pl-3 pr-4 whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1.5 flex-nowrap whitespace-nowrap">
                            {dlItem &&
                            (dlItem.status === 'downloading' ||
                              dlItem.status === 'ingesting' ||
                              dlItem.status === 'queued') ? (
                              <div className="flex items-center gap-2.5 whitespace-nowrap">
                                <div className="w-24 h-1 rounded-full bg-zinc-100 overflow-hidden shrink-0">
                                  <div
                                    className="h-full bg-zinc-900 rounded-full transition-all"
                                    style={{ width: `${dlPct ?? 35}%` }}
                                  />
                                </div>
                                <span className="text-[11px] text-zinc-900 tabular-nums whitespace-nowrap">
                                  {dlItem.status === 'ingesting'
                                    ? '入库中...'
                                    : dlItem.status === 'queued'
                                      ? '排队中'
                                      : dlPct !== null
                                        ? `下载中 ${dlPct}%`
                                        : '下载中...'}
                                </span>
                              </div>
                            ) : canDirect ? (
                              <>
                                <button
                                  type="button"
                                  disabled={busyAction !== null || Boolean(downloadStatus?.running)}
                                  onClick={() => void onStartDownloads([ugcId])}
                                  className="h-7 px-3 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white text-[11px] font-medium transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
                                >
                                  下载安装
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onCopyText(String(ugcId), 'ugc_id')}
                                  title="复制 ugc_id"
                                  className="w-7 h-7 rounded-full bg-white border border-zinc-200/90 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 flex items-center justify-center transition-colors shrink-0"
                                >
                                  <Copy className="w-3.5 h-3.5" />
                                </button>
                              </>
                            ) : (
                              <>
                                {isHinted ? (
                                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-medium whitespace-nowrap shrink-0">
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                    已登记监听
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={busyAction !== null}
                                    onClick={() => void onOpenWebAndHint(mod)}
                                    title="打开 CurseForge 网页并登记 Downloads 目录自动匹配"
                                    className="h-7 px-2.5 rounded-full bg-white border border-zinc-200/90 text-zinc-800 hover:bg-zinc-100 text-[11px] font-medium inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
                                  >
                                    <ExternalLink className="w-3 h-3 shrink-0" />
                                    <span>打开网页并登记</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => onCopyText(mod.name, '模组名称')}
                                  title="复制模组名称"
                                  className="w-7 h-7 rounded-full bg-white border border-zinc-200/90 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 flex items-center justify-center transition-colors shrink-0"
                                >
                                  <Copy className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setUploadTarget(mod);
                                    fileInputRef.current?.click();
                                  }}
                                  title="手动上传 .zip/.pak 并绑定此模组"
                                  className="h-7 px-2.5 rounded-full bg-white border border-zinc-200/90 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 text-[11px] font-medium inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
                                >
                                  <Upload className="w-3 h-3 shrink-0" />
                                  <span>上传</span>
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
