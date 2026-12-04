import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  Globe,
  Home,
  Layers,
  Loader2,
  Palette,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  openExternalUrl,
  type CanvasViewBounds,
  type CanvasViewState,
  type DesktopCanvasApi,
} from '../desktop';
import type { NavTab } from '../types';

const CANVAS_HOME_URL = 'https://canvas.playinzoi.com';
const DEFAULT_VIEW_STATE: CanvasViewState = {
  attached: false,
  visible: false,
  url: CANVAS_HOME_URL,
  title: '',
  loading: false,
  canGoBack: false,
  canGoForward: false,
  error: null,
};

interface CanvasCommunityPageProps {
  presetsCount: number;
  /** 页面内存在原生无法覆盖的弹窗（如 ConfirmDialog）时，隐藏内置视图。 */
  overlayBlocked?: boolean;
  onNavigate: (tab: NavTab) => void;
}

/** 桌面端 IPC 失败时静默吞掉，避免未处理的 Promise rejection。 */
function silence<T>(task: Promise<T> | undefined): void {
  void Promise.resolve(task).catch(() => undefined);
}

/** 从原生 `WebContentsView` 桥安全取用，兼容旧版 preload 未注入 `canvas` 的情况。 */
function useCanvasApi(): DesktopCanvasApi | null {
  return useMemo(() => {
    if (typeof window === 'undefined') return null;
    const api = window.desktopApi;
    if (!api || api.isDesktop !== true) return null;
    return api.canvas ?? null;
  }, []);
}

export function CanvasCommunityPage({
  presetsCount,
  overlayBlocked = false,
  onNavigate,
}: CanvasCommunityPageProps) {
  const canvasApi = useCanvasApi();
  return canvasApi ? (
    <CanvasDesktopView
      canvasApi={canvasApi}
      presetsCount={presetsCount}
      overlayBlocked={overlayBlocked}
      onNavigate={onNavigate}
    />
  ) : (
    <CanvasWebGuide presetsCount={presetsCount} onNavigate={onNavigate} />
  );
}

/** Electron 桌面模式：精简导航条 + 原生 WebContentsView 宿主区。 */
function CanvasDesktopView({
  canvasApi,
  presetsCount,
  overlayBlocked,
  onNavigate,
}: CanvasCommunityPageProps & { canvasApi: DesktopCanvasApi }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [viewState, setViewState] = useState<CanvasViewState>(DEFAULT_VIEW_STATE);
  // 宿主区尺寸（不含位置），用于判断视图是否可安全显示。
  const [hostSize, setHostSize] = useState({ width: 0, height: 0 });
  const sizeRef = useRef({ width: 0, height: 0 });
  const shownRef = useRef(false);
  const overlayBlockedRef = useRef(overlayBlocked);

  const displayUrl = viewState.url || CANVAS_HOME_URL;
  const canShow = !overlayBlocked && hostSize.width > 0 && hostSize.height > 0;

  useEffect(() => {
    const unsubscribe = canvasApi.onStateChange((state) => setViewState(state));
    void canvasApi
      .getState()
      .then((state) => setViewState(state))
      .catch(() => undefined);
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe();
      shownRef.current = false;
      sizeRef.current = { width: 0, height: 0 };
      // 保活：仅从窗口移除视图，不销毁页面会话。
      silence(canvasApi.hide());
    };
  }, [canvasApi]);

  const measure = useCallback(() => {
    const host = hostRef.current;
    if (!host) return;
    const rect = host.getBoundingClientRect();
    const next = {
      width: Math.max(0, Math.round(rect.width)),
      height: Math.max(0, Math.round(rect.height)),
    };
    if (sizeRef.current.width !== next.width || sizeRef.current.height !== next.height) {
      sizeRef.current = next;
      setHostSize(next);
    }
    if (!overlayBlockedRef.current && next.width > 0 && next.height > 0 && shownRef.current) {
      silence(
        canvasApi.setBounds({
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: next.width,
          height: next.height,
        }),
      );
    }
  }, [canvasApi]);

  useEffect(() => {
    const onResize = () => measure();
    measure();
    window.addEventListener('resize', onResize);

    const host = hostRef.current;
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => measure());
      if (host) observer.observe(host);
    }

    return () => {
      window.removeEventListener('resize', onResize);
      observer?.disconnect();
    };
  }, [measure]);

  useEffect(() => {
    overlayBlockedRef.current = overlayBlocked;
    if (overlayBlocked) {
      shownRef.current = false;
      silence(canvasApi.hide());
      return;
    }
    const host = hostRef.current;
    if (!host || hostSize.width <= 0 || hostSize.height <= 0) return;
    const rect = host.getBoundingClientRect();
    const bounds: CanvasViewBounds = {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.max(0, Math.round(rect.width)),
      height: Math.max(0, Math.round(rect.height)),
    };
    if (bounds.width <= 0 || bounds.height <= 0) return;

    if (shownRef.current) {
      silence(canvasApi.setBounds(bounds));
    } else {
      shownRef.current = true;
      silence(canvasApi.show(bounds));
    }
  }, [canvasApi, overlayBlocked]);

  return (
    <div className="h-full flex flex-col overflow-hidden bg-white">
      {/* 顶部精简导航条 */}
      <div className="h-[46px] px-4 border-b border-zinc-200/90 bg-white flex items-center gap-2 shrink-0">
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => silence(canvasApi.goBack())}
            disabled={!viewState.canGoBack}
            title="后退"
            aria-label="后退"
            className="w-7 h-7 rounded-full inline-flex items-center justify-center text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 disabled:text-zinc-300 disabled:hover:bg-transparent disabled:cursor-not-allowed transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => silence(canvasApi.goForward())}
            disabled={!viewState.canGoForward}
            title="前进"
            aria-label="前进"
            className="w-7 h-7 rounded-full inline-flex items-center justify-center text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 disabled:text-zinc-300 disabled:hover:bg-transparent disabled:cursor-not-allowed transition-colors"
          >
            <ArrowRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => silence(canvasApi.reload())}
            title="刷新"
            aria-label="刷新"
            className="w-7 h-7 rounded-full inline-flex items-center justify-center text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${viewState.loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => silence(canvasApi.home())}
            title="回到 Canvas 首页"
            aria-label="回到 Canvas 首页"
            className="w-7 h-7 rounded-full inline-flex items-center justify-center text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 transition-colors"
          >
            <Home className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-w-0 h-7 px-3 rounded-full bg-zinc-100 text-[12px] text-zinc-600 flex items-center gap-2">
          <Globe className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
          <span className="truncate font-mono text-[11px]" title={viewState.title || displayUrl}>
            {displayUrl}
          </span>
          {viewState.loading && (
            <span className="ml-auto shrink-0 text-[11px] text-zinc-400">加载中...</span>
          )}
        </div>

        <span className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-medium shrink-0">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
          持久登录会话
        </span>

        <button
          type="button"
          onClick={() => void openExternalUrl(displayUrl)}
          className="h-7 px-3 rounded-full bg-white border border-zinc-200/90 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900 inline-flex items-center gap-1 shrink-0 transition-colors"
        >
          <ExternalLink className="w-3 h-3" />
          外部浏览器
        </button>

        <button
          type="button"
          onClick={() => onNavigate('canvas-presets')}
          className="h-7 px-3 rounded-full bg-zinc-100 hover:bg-zinc-200/70 text-[11px] font-medium text-zinc-700 shrink-0 transition-colors tabular-nums"
        >
          本地预设 ({presetsCount})
        </button>
      </div>

      {/* 内置视图宿主区（原生 WebContentsView 覆盖于此区域） */}
      <div ref={hostRef} className="flex-1 relative min-h-0 bg-[#FAFAFA]">
        {overlayBlocked ? (
          <div className="absolute inset-0 flex items-center justify-center px-6">
            <div className="flex items-center gap-2 text-[12px] text-zinc-500">
              <Globe className="w-4 h-4 text-zinc-400" />
              已暂时隐藏内置页面以显示操作弹窗
            </div>
          </div>
        ) : viewState.error ? (
          <div className="absolute inset-0 flex items-center justify-center px-6 py-8">
            <div className="w-full max-w-[420px] bg-white border border-zinc-200/90 rounded-xl p-6 flex flex-col items-center gap-3 text-center">
              <div className="w-10 h-10 rounded-xl bg-amber-50/40 border border-amber-200/80 flex items-center justify-center text-amber-600">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="text-[14px] font-semibold text-zinc-900">内置页面加载失败</div>
              <p className="text-[12px] text-zinc-500 leading-relaxed break-all">
                {viewState.error}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => silence(canvasApi.reload())}
                  className="h-8 px-3.5 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors"
                >
                  <RefreshCw className={viewState.loading ? 'w-3.5 h-3.5 animate-spin' : 'w-3.5 h-3.5'} />
                  重新加载
                </button>
                <button
                  type="button"
                  onClick={() => void openExternalUrl(displayUrl)}
                  className="h-8 px-3.5 rounded-full bg-white border border-zinc-200/90 text-zinc-700 hover:bg-zinc-50 hover:border-zinc-300 text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  在外部浏览器打开
                </button>
              </div>
            </div>
          </div>
        ) : !canShow ? (
          <div className="absolute inset-0 flex items-center justify-center gap-2 text-[12px] text-zinc-400">
            <Loader2 className="w-4 h-4 animate-spin" />
            正在准备 Canvas 视图...
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Web 浏览器模式：保留原有引导卡片，100% 向后兼容。 */
function CanvasWebGuide({
  presetsCount,
  onNavigate,
}: {
  presetsCount: number;
  onNavigate: (tab: NavTab) => void;
}) {
  return (
    <div className="px-8 py-10">
      <div className="max-w-[780px] mx-auto bg-white border border-zinc-200/90 rounded-2xl p-8 flex flex-col gap-6">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-xl bg-zinc-100 flex items-center justify-center shrink-0 text-zinc-900">
            <Globe className="w-6 h-6" />
          </div>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-[18px] font-semibold text-zinc-900">
                Canvas 社区内置浏览器（桌面端专属能力）
              </h2>
              <span className="px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-600 text-[11px] font-medium">
                Phase 4 Electron 桌面版
              </span>
            </div>
            <p className="text-[13px] text-zinc-600 leading-relaxed">
              当前运行在 Web 管理面板模式。在即将推出的 ZOIKit 独立桌面端中，此标签页将直接内嵌官方{' '}
              <span className="font-mono text-zinc-800">canvas.playinzoi.com</span>{' '}
              社区视图，支持持久化登录态、实时嗅探作品前置模组并在右侧伴随栏一键补齐全部缺失依赖。
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="p-4 rounded-xl bg-[#FAFAFA] border border-zinc-200/80 space-y-1.5">
            <Sparkles className="w-4 h-4 text-zinc-700" />
            <div className="text-[13px] font-semibold text-zinc-900">实时前置嗅探</div>
            <p className="text-[12px] text-zinc-500 leading-relaxed">
              打开任意作品页即可自动比对本地安全库，列出已安装与缺失前置清单。
            </p>
          </div>
          <div className="p-4 rounded-xl bg-[#FAFAFA] border border-zinc-200/80 space-y-1.5">
            <Layers className="w-4 h-4 text-zinc-700" />
            <div className="text-[13px] font-semibold text-zinc-900">下载拦截直通安全库</div>
            <p className="text-[12px] text-zinc-500 leading-relaxed">
              点击网页下载自动拦截入库安全库并完成防清空部署，无需手动解压。
            </p>
          </div>
          <div className="p-4 rounded-xl bg-[#FAFAFA] border border-zinc-200/80 space-y-1.5">
            <Palette className="w-4 h-4 text-zinc-700" />
            <div className="text-[13px] font-semibold text-zinc-900">本地预设已就绪</div>
            <p className="text-[12px] text-zinc-500 leading-relaxed tabular-nums">
              已扫描到本地 {presetsCount} 套 Canvas 预设，可先在「Canvas 预设」页检查缺失。
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-zinc-100">
          <a
            href="https://canvas.playinzoi.com"
            target="_blank"
            rel="noopener noreferrer"
            className="h-9 px-4 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors"
          >
            <span>在外部浏览器打开 Canvas 社区</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
          <button
            type="button"
            onClick={() => onNavigate('canvas-presets')}
            className="h-9 px-4 rounded-full bg-white border border-zinc-200/90 text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900 text-[12px] font-medium transition-colors"
          >
            查看本地 Canvas 预设 ({presetsCount})
          </button>
          <button
            type="button"
            onClick={() => onNavigate('curseforge')}
            className="h-9 px-4 rounded-full bg-white border border-zinc-200/90 text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900 text-[12px] font-medium transition-colors"
          >
            浏览 CurseForge 商店
          </button>
        </div>
      </div>
    </div>
  );
}
