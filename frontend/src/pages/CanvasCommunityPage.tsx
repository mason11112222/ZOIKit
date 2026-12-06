import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  Globe,
  Home,
  Layers,
  Loader2,
  Minus,
  Palette,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { checkCanvasDependencies, upsertCanvasPresetMeta } from '../api';
import {
  openExternalUrl,
  type CanvasSniffedState,
  type CanvasViewBounds,
  type CanvasViewState,
  type DesktopCanvasApi,
} from '../desktop';
import type { CanvasDependencyCheckResponse, CanvasDependencyItem, NavTab, PresetRecord } from '../types';

const CANVAS_HOME_URL = 'https://canvas.playinzoi.com';
const CANVAS_ZOOM_STORAGE_KEY = 'zoikit:canvas:zoom';
const CANVAS_ZOOM_MIN = 0.5;
const CANVAS_ZOOM_MAX = 1.5;
const CANVAS_ZOOM_STEP = 0.1;
const CANVAS_AUTO_DESIGN_WIDTH = 1640;
const CANVAS_AUTO_ZOOM_MIN = 0.6;
const CANVAS_AUTO_ZOOM_MAX = 1.0;

type CanvasZoomPreference = 'auto' | number;

function computeAutoZoom(width: number): number {
  if (!Number.isFinite(width) || width <= 0) return 1.0;
  const raw = Math.min(CANVAS_AUTO_ZOOM_MAX, Math.max(CANVAS_AUTO_ZOOM_MIN, width / CANVAS_AUTO_DESIGN_WIDTH));
  return Math.round(raw * 50) / 50; // 2% steps to avoid micro-jitter while dragging
}

function loadSavedCanvasZoom(): CanvasZoomPreference {
  try {
    const raw = window.localStorage.getItem(CANVAS_ZOOM_STORAGE_KEY);
    if (!raw || raw === 'auto') return 'auto';
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return 'auto';
    return Math.round(Math.min(CANVAS_ZOOM_MAX, Math.max(CANVAS_ZOOM_MIN, parsed)) * 100) / 100;
  } catch {
    return 'auto';
  }
}

const DEFAULT_VIEW_STATE: CanvasViewState = {
  attached: false,
  visible: false,
  url: CANVAS_HOME_URL,
  title: '',
  loading: false,
  canGoBack: false,
  canGoForward: false,
  zoomFactor: 1.0,
  error: null,
};

interface CanvasCommunityPageProps {
  presetsCount: number;
  localPresets: PresetRecord[];
  onPresetMetaUpdated?: () => void;
  onOpenLocalPreset?: (presetKey: string) => void;
  pendingUrl?: string | null;
  onConsumePendingUrl?: () => void;
  /** 页面内存在原生无法覆盖的弹窗（如 ConfirmDialog）时，隐藏内置视图。 */
  overlayBlocked?: boolean;
  onNavigate: (tab: NavTab) => void;
  scanVersion: number;
  actionBusy: boolean;
  snifferLoggingEnabled: boolean;
  onEnableAndDeploy: (projectNames: string[], hasVaultOnly: boolean) => Promise<void>;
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

export function CanvasCommunityPage(props: CanvasCommunityPageProps) {
  const canvasApi = useCanvasApi();
  return canvasApi ? (
    <CanvasDesktopView canvasApi={canvasApi} {...props} />
  ) : (
    <CanvasWebGuide presetsCount={props.presetsCount} onNavigate={props.onNavigate} />
  );
}

/** Electron 桌面模式：精简导航条 + 原生 WebContentsView 宿主区。 */
function CanvasDesktopView({
  canvasApi,
  presetsCount,
  localPresets,
  onPresetMetaUpdated,
  onOpenLocalPreset,
  pendingUrl,
  onConsumePendingUrl,
  overlayBlocked,
  onNavigate,
  scanVersion,
  actionBusy,
  snifferLoggingEnabled,
  onEnableAndDeploy,
}: CanvasCommunityPageProps & { canvasApi: DesktopCanvasApi }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [viewState, setViewState] = useState<CanvasViewState>(DEFAULT_VIEW_STATE);
  // 宿主区完整矩形，用于同步原生 WebContentsView 位置与尺寸。
  const [hostBounds, setHostBounds] = useState<CanvasViewBounds>({
    x: 0,
    y: 0,
    width: 0,
    height: 0,
  });
  const boundsRef = useRef<CanvasViewBounds>({ x: 0, y: 0, width: 0, height: 0 });
  const shownRef = useRef(false);
  const shouldHide = Boolean(overlayBlocked || (viewState.error && !pendingUrl));
  const shouldHideRef = useRef(shouldHide);
  const [sniffed, setSniffed] = useState<CanvasSniffedState | null>(null);
  const [checked, setChecked] = useState<{
    source: CanvasSniffedState;
    version: number;
    result?: CanvasDependencyCheckResponse;
    error?: string;
  } | null>(null);
  const [panelChoices, setPanelChoices] = useState<Record<string, boolean>>({});
  const canvasId = sniffed?.canvasId ?? null;
  const normalizedCanvasId = canvasId?.toLowerCase();
  const localPreset = normalizedCanvasId
    ? localPresets.find((preset) => preset.preset_id.toLowerCase() === normalizedCanvasId)
    : undefined;
  const persistedMeta = useRef(new Set<string>());
  const authorName = sniffed?.authorName?.trim();
  const unavailableCount = sniffed?.unavailableCount;
  useEffect(() => {
    if (!canvasId || (!authorName && !(unavailableCount && unavailableCount > 0))) return;
    const key = `${canvasId}|${authorName ?? ''}|${unavailableCount ?? ''}`;
    if (persistedMeta.current.has(key)) return;
    persistedMeta.current.add(key);

    void upsertCanvasPresetMeta({
      preset_id: canvasId,
      author_name: authorName || undefined,
      unavailable_count: unavailableCount,
    }).then((meta) => {
      if (localPreset && (localPreset.author !== meta.author_name
        || (localPreset.unavailable_mod_count ?? 0) !== meta.unavailable_count)) {
        onPresetMetaUpdated?.();
      }
    }).catch(() => persistedMeta.current.delete(key));
  }, [canvasId, authorName, unavailableCount, localPreset, onPresetMetaUpdated]);

  const deferred = localPreset?.health === 'deferred' || localPreset?.is_deferred;
  const localStatus = deferred ? '已下载 · 缺前置待补' : localPreset ? '本地已下载' : '本地未下载';
  const localStatusTone = deferred
    ? 'bg-amber-50 text-amber-700'
    : localPreset ? 'bg-emerald-50 text-emerald-700' : 'bg-zinc-100 text-zinc-600';
  const localStatusClass = `inline-flex h-7 shrink-0 items-center rounded-full px-2.5 text-[11px] font-medium ${localStatusTone}`;
  const openLocalPreset = localPreset && onOpenLocalPreset
    ? () => onOpenLocalPreset(localPreset.preset_key)
    : undefined;
  const panelKey = canvasId ?? '';
  const total = sniffed?.dependencies.length ?? 0;
  const check = checked?.source === sniffed ? checked : null;
  const result = check?.result;
  const panelOpen = panelChoices[panelKey] ?? Boolean(canvasId && (total > 0 || (sniffed?.unavailableCount ?? 0) > 0));
  const pending = Boolean(canvasId && (!check || check.version !== scanVersion));

  useEffect(() => {
    let live = true;
    let pushed = false;
    const unsubscribe = canvasApi.onDependenciesChange?.((state) => {
      pushed = true;
      setSniffed(state);
    });
    void canvasApi.getDependencies?.().then((state) => {
      if (live && !pushed) setSniffed(state);
    }).catch(() => undefined);
    return () => {
      live = false;
      unsubscribe?.();
    };
  }, [canvasApi]);

  useEffect(() => {
    if (!sniffed?.canvasId) return;
    const controller = new AbortController();
    void checkCanvasDependencies(sniffed, controller.signal).then((result) => {
      if (!controller.signal.aborted) setChecked({ source: sniffed, version: scanVersion, result });
    }).catch((error) => {
      if (!controller.signal.aborted) {
        setChecked({
          source: sniffed,
          version: scanVersion,
          error: error instanceof Error ? error.message : '检查前置依赖失败',
        });
      }
    });
    return () => controller.abort();
  }, [sniffed, scanVersion]);

  const displayUrl = viewState.url || CANVAS_HOME_URL;
  const canShow = !shouldHide && hostBounds.width > 0 && hostBounds.height > 0;

  const [zoomPref, setZoomPref] = useState<CanvasZoomPreference>(() => loadSavedCanvasZoom());
  const zoomPrefRef = useRef<CanvasZoomPreference>(zoomPref);
  zoomPrefRef.current = zoomPref;
  const lastAppliedZoomRef = useRef<number | null>(null);

  useEffect(() => {
    const unsubscribe = canvasApi.onStateChange((state) => {
      setViewState(state);
      // If user used Ctrl +/-/0 inside the WebContentsView, sync to manual preference.
      if (
        typeof state.zoomFactor === 'number' &&
        Number.isFinite(state.zoomFactor) &&
        lastAppliedZoomRef.current !== null &&
        Math.abs(state.zoomFactor - lastAppliedZoomRef.current) > 0.005
      ) {
        lastAppliedZoomRef.current = state.zoomFactor;
        setZoomPref(state.zoomFactor);
        try {
          window.localStorage.setItem(CANVAS_ZOOM_STORAGE_KEY, String(state.zoomFactor));
        } catch {}
      }
    });
    void canvasApi
      .getState()
      .then((state) => setViewState(state))
      .catch(() => undefined);
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe();
      shownRef.current = false;
      boundsRef.current = { x: 0, y: 0, width: 0, height: 0 };
      // 保活：仅从窗口隐藏视图，不销毁页面会话。
      silence(canvasApi.hide());
    };
  }, [canvasApi]);

  const effectiveZoom =
    zoomPref === 'auto'
      ? computeAutoZoom(hostBounds.width)
      : zoomPref;

  useEffect(() => {
    if (!canvasApi.setZoomFactor || hostBounds.width <= 0) return;
    if (lastAppliedZoomRef.current !== null && Math.abs(lastAppliedZoomRef.current - effectiveZoom) < 0.005) {
      return;
    }
    lastAppliedZoomRef.current = effectiveZoom;
    silence(canvasApi.setZoomFactor(effectiveZoom));
  }, [canvasApi, effectiveZoom, hostBounds.width]);

  const zoomFactor = typeof viewState.zoomFactor === 'number' ? viewState.zoomFactor : effectiveZoom;
  const applyManualZoom = useCallback(
    (next: number) => {
      if (!canvasApi.setZoomFactor) return;
      const clamped = Math.round(Math.min(CANVAS_ZOOM_MAX, Math.max(CANVAS_ZOOM_MIN, next)) * 100) / 100;
      setZoomPref(clamped);
      lastAppliedZoomRef.current = clamped;
      try {
        window.localStorage.setItem(CANVAS_ZOOM_STORAGE_KEY, String(clamped));
      } catch {}
      silence(canvasApi.setZoomFactor(clamped));
    },
    [canvasApi],
  );
  const enableAutoZoom = useCallback(() => {
    setZoomPref('auto');
    try {
      window.localStorage.setItem(CANVAS_ZOOM_STORAGE_KEY, 'auto');
    } catch {}
  }, []);

  const measure = useCallback(() => {
    const host = hostRef.current;
    if (!host) return;
    const rect = host.getBoundingClientRect();
    const next: CanvasViewBounds = {
      x: Math.max(0, Math.round(rect.x)),
      y: Math.max(0, Math.round(rect.y)),
      width: Math.max(0, Math.round(rect.width)),
      height: Math.max(0, Math.round(rect.height)),
    };
    const prev = boundsRef.current;
    if (
      prev.x !== next.x ||
      prev.y !== next.y ||
      prev.width !== next.width ||
      prev.height !== next.height
    ) {
      boundsRef.current = next;
      setHostBounds(next);
    }
    if (!shouldHideRef.current && next.width > 0 && next.height > 0 && shownRef.current) {
      silence(canvasApi.setBounds(next));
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
    shouldHideRef.current = shouldHide;
    if (shouldHide) {
      shownRef.current = false;
      silence(canvasApi.hide());
      return;
    }
    if (hostBounds.width <= 0 || hostBounds.height <= 0) return;

    const targetUrl = (() => {
      if (!pendingUrl) return undefined;
      try {
        const current = new URL(viewState.url);
        const target = new URL(pendingUrl);
        if (current.hostname === 'canvas.playinzoi.com' && target.hostname === 'canvas.playinzoi.com') {
          const locale = current.pathname.match(/^\/([a-z]{2,3}(?:-[a-z0-9]{2,4})?)(?:\/|$)/i)?.[1];
          if (locale && /^\/zh-CN\/creation\//i.test(target.pathname)) {
            target.pathname = target.pathname.replace(/^\/zh-CN\//i, `/${locale}/`);
            return target.href;
          }
        }
      } catch {
        // ignore invalid URL
      }
      return pendingUrl;
    })();

    if (shownRef.current) {
      silence(canvasApi.setBounds(hostBounds));
      if (targetUrl) silence(canvasApi.navigate(targetUrl));
    } else {
      shownRef.current = true;
      silence(canvasApi.show(hostBounds, targetUrl));
    }
    if (pendingUrl) onConsumePendingUrl?.();
  }, [canvasApi, shouldHide, hostBounds, pendingUrl, onConsumePendingUrl, viewState.url]);

  return (
    <div className="h-full flex flex-col overflow-hidden bg-white">
      {/* 顶部精简导航条 */}
      <div className="flex min-h-[46px] shrink-0 flex-wrap items-center gap-2 border-b border-zinc-200/90 bg-white px-4 py-2">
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

        <div className="flex h-7 min-w-0 flex-1 basis-28 items-center gap-2 rounded-full bg-zinc-100 px-3 text-[12px] text-zinc-600">
          <Globe className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
          <span className="truncate font-mono text-[11px]" title={viewState.title || displayUrl}>
            {displayUrl}
          </span>
          {viewState.loading && (
            <span className="ml-auto shrink-0 text-[11px] text-zinc-400">加载中...</span>
          )}
        </div>

        {canvasId ? (
          <>
            <button
              type="button"
              onClick={() => silence(viewState.canGoBack ? canvasApi.goBack() : canvasApi.home())}
              className="h-7 shrink-0 rounded-full border border-zinc-200 px-3 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100"
            >
              返回列表
            </button>
            {openLocalPreset ? (
              <button type="button" onClick={openLocalPreset} className={`${localStatusClass} hover:brightness-95`}>
                {localStatus}
              </button>
            ) : (
              <span className={localStatusClass}>{localStatus}</span>
            )}
          </>
        ) : (
          <span className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-medium shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            持久登录会话
          </span>
        )}

        {canvasApi.setZoomFactor && (
          <div
            className="h-7 px-1 rounded-full bg-white border border-zinc-200/90 inline-flex items-center gap-0.5 shrink-0"
            title="页面缩放（默认自适应窗口宽度，支持 Ctrl +/-/0 手动微调）"
          >
            <button
              type="button"
              onClick={() => applyManualZoom(zoomFactor - CANVAS_ZOOM_STEP)}
              disabled={zoomFactor <= CANVAS_ZOOM_MIN}
              title="缩小"
              aria-label="缩小页面"
              className="w-5 h-5 rounded-full inline-flex items-center justify-center text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 disabled:text-zinc-300 disabled:hover:bg-transparent transition-colors"
            >
              <Minus className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => (zoomPref === 'auto' ? applyManualZoom(1.0) : enableAutoZoom())}
              title={zoomPref === 'auto' ? '当前为自适应窗口缩放，点击切换 100%' : '点击恢复自适应窗口缩放'}
              className={`px-1.5 text-[11px] font-medium tabular-nums transition-colors ${
                zoomPref === 'auto' ? 'text-emerald-700 hover:text-emerald-800' : 'text-zinc-700 hover:text-zinc-900'
              }`}
            >
              {zoomPref === 'auto' ? `自适应 ${Math.round(zoomFactor * 100)}%` : `${Math.round(zoomFactor * 100)}%`}
            </button>
            <button
              type="button"
              onClick={() => applyManualZoom(zoomFactor + CANVAS_ZOOM_STEP)}
              disabled={zoomFactor >= CANVAS_ZOOM_MAX}
              title="放大"
              aria-label="放大页面"
              className="w-5 h-5 rounded-full inline-flex items-center justify-center text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 disabled:text-zinc-300 disabled:hover:bg-transparent transition-colors"
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>
        )}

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
        {canvasApi.onDependenciesChange && (
          <button
            type="button"
            aria-expanded={panelOpen}
            aria-controls={panelOpen ? 'canvas-dependencies' : undefined}
            title={panelOpen ? '收起作品助手' : '展开作品助手'}
            onClick={() => setPanelChoices((choices) => ({ ...choices, [panelKey]: !panelOpen }))}
            className={`flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[11px] font-medium transition-colors ${panelOpen ? 'border-zinc-300 bg-zinc-100 text-zinc-900 hover:bg-zinc-200/70' : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'}`}
          >
            {panelOpen ? <PanelRightClose className="h-3.5 w-3.5" /> : <PanelRightOpen className="h-3.5 w-3.5" />}
            作品助手
            {total > 0 && (
              <span
                title={result ? '缺失 / 总数' : '已检测到的前置总数'}
                className={`rounded-full px-1.5 tabular-nums ${result?.missing_count ? 'bg-rose-50 text-rose-600' : 'bg-zinc-200/60 text-zinc-600'}`}
              >
                {result ? `${result.missing_count}/${total}` : total}
              </span>
            )}
          </button>
        )}
      </div>

      {/* 内置视图宿主区（原生 WebContentsView 覆盖于此区域） */}
      <div className="flex min-h-0 flex-1">
      <div ref={hostRef} className="flex-1 relative min-w-0 min-h-0 bg-[#FAFAFA]">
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
      {panelOpen && (
        <CanvasDependencyPanel
          sniffed={sniffed}
          localPresetStatus={
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className={localStatusClass}>{localStatus}</span>
              {openLocalPreset && (
                <button type="button" onClick={openLocalPreset} className="h-7 rounded-full border border-zinc-200 bg-white px-2.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100">
                  查看本地预设
                </button>
              )}
            </div>
          }
          result={result}
          pending={pending}
          error={check?.error}
          actionBusy={actionBusy}
          snifferLoggingEnabled={snifferLoggingEnabled}
          onCollapse={() => setPanelChoices((choices) => ({ ...choices, [panelKey]: false }))}
          getLogs={canvasApi.getLogs}
          onEnableAndDeploy={onEnableAndDeploy}
        />
      )}
      </div>
    </div>
  );
}

const DEPENDENCY_BUTTON = 'h-8 rounded-full border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50';

function CanvasDependencyPanel({
  sniffed,
  localPresetStatus,
  result,
  pending,
  error,
  actionBusy,
  snifferLoggingEnabled,
  onCollapse,
  getLogs,
  onEnableAndDeploy,
}: Pick<CanvasCommunityPageProps, 'actionBusy' | 'snifferLoggingEnabled' | 'onEnableAndDeploy'> & {
  sniffed: CanvasSniffedState | null;
  localPresetStatus: ReactNode;
  result: CanvasDependencyCheckResponse | undefined;
  pending: boolean;
  error?: string;
  onCollapse: () => void;
  getLogs?: DesktopCanvasApi['getLogs'];
}) {
  const [logCopy, setLogCopy] = useState<'idle' | 'copying' | 'copied' | 'error'>('idle');
  useEffect(() => {
    if (logCopy !== 'copied' && logCopy !== 'error') return;
    const timeout = window.setTimeout(() => setLogCopy('idle'), 2500);
    return () => window.clearTimeout(timeout);
  }, [logCopy]);

  async function copyLogs() {
    setLogCopy('copying');
    try {
      const logs = await getLogs?.();
      if (!logs) throw new Error('Canvas diagnostics unavailable');
      await navigator.clipboard.writeText(`${logs.logPath}\n${logs.text}`);
      setLogCopy('copied');
    } catch {
      setLogCopy('error');
    }
  }
  const items = result?.items ?? [];
  const unavailableCount = sniffed?.unavailableCount ?? 0;
  const showLogs = snifferLoggingEnabled && getLogs;
  const projects = items.flatMap((item) =>
    item.presence !== 'missing' && !item.enabled && item.project_name ? [item.project_name] : [],
  );
  const hasVaultOnly = Boolean(result?.vault_only_count);
  const counts = result ? [
    ['已就绪', result.ready_count],
    ['未启用', result.disabled_count],
    ['安全库待部署', result.vault_only_count],
    ['缺失', result.missing_count],
  ] as const : [];

  return (
    <aside id="canvas-dependencies" aria-label="作品助手" className="flex w-[320px] shrink-0 flex-col border-l border-zinc-200 bg-[#FAFAFA]">
      <header className="border-b border-zinc-200 px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-zinc-900">作品助手</h2>
          <button
            type="button"
            onClick={onCollapse}
            title="收起作品助手"
            aria-label="收起作品助手"
            className="inline-flex h-7 items-center gap-1 rounded-full border border-zinc-200 bg-white px-2.5 text-[11px] font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 transition-colors"
          >
            <PanelRightClose className="h-3.5 w-3.5" />
            收起
          </button>
        </div>
        {sniffed?.canvasId && (
          <>
            <div className="mt-1 break-words text-xs text-zinc-600">{sniffed.title || sniffed.canvasId}</div>
            {localPresetStatus}
          </>
        )}
        {result && (
          <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs text-zinc-600">
            {counts.map(([label, count]) => (
              <div key={label} className="flex justify-between gap-2">
                <dt>{label}</dt>
                <dd className="font-medium tabular-nums text-zinc-900">{count}</dd>
              </div>
            ))}
          </dl>
        )}
      </header>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-3">
        {unavailableCount > 0 && (
          <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
            <h3 className="font-semibold tabular-nums">发现 {unavailableCount} 个已失效前置模组</h3>
            <p className="mt-1">该 CurseForge 模组已被删除或访问受限，游戏内可能无法自动补齐。</p>
          </div>
        )}
        {pending && <p role="status" className="text-xs text-zinc-500">正在检查前置依赖…</p>}
        {!pending && error && <p role="alert" className="break-words text-xs text-rose-600">{error}</p>}
        {!pending && !error && items.length === 0 && unavailableCount === 0 && (
          <p className="text-xs text-zinc-500">
            {sniffed?.canvasId ? '暂未检测到前置模组。' : '打开 Canvas 作品查看前置依赖。'}
          </p>
        )}
        {items.map((item) => (
          <article key={item.key} className="rounded-xl border border-zinc-200 bg-white p-3">
            <h3 className="break-words text-sm font-medium text-zinc-900">{item.name}</h3>
            <div className="mt-2 flex items-center justify-between gap-2">
              <DependencyStatus item={item} />
              {item.presence === 'vault_only' || (item.presence !== 'missing' && !item.enabled && item.project_name) ? (
                <button
                  type="button"
                  disabled={pending || actionBusy}
                  className={DEPENDENCY_BUTTON}
                  onClick={() => silence(onEnableAndDeploy(
                    !item.enabled && item.project_name ? [item.project_name] : [],
                    item.presence === 'vault_only',
                  ))}
                >启用</button>
              ) : (
                <button type="button" className={DEPENDENCY_BUTTON} onClick={() => silence(openExternalUrl(item.website_url))}>
                  {item.presence === 'missing' ? '去网页订阅' : '打开网页'}
                </button>
              )}
            </div>
          </article>
        ))}
      </div>
      {(showLogs || Boolean(result?.missing_count) || projects.length > 0 || hasVaultOnly) && (
        <footer className="grid gap-2 border-t border-zinc-200 bg-white p-3">
          {Boolean(result?.missing_count) && (
            <p className="text-xs text-zinc-500">提示：在 Canvas 点预约下载后，进游戏会自动弹窗批量下载前置。</p>
          )}
          {(projects.length > 0 || hasVaultOnly) && (
            <button
              type="button"
              disabled={pending || actionBusy}
              onClick={() => silence(onEnableAndDeploy([...new Set(projects)], hasVaultOnly))}
              className={DEPENDENCY_BUTTON}
            >一键启用前置</button>
          )}
          {showLogs && (
            <button
              type="button"
              disabled={logCopy === 'copying'}
              onClick={() => void copyLogs()}
              className="justify-self-end rounded-full px-2.5 py-1 text-[11px] text-zinc-600 hover:bg-zinc-100"
            >
              <span aria-live="polite">
                {logCopy === 'copied' ? '已复制' : logCopy === 'error' ? '复制失败，点击重试' : '复制诊断日志'}
              </span>
            </button>
          )}
        </footer>
      )}
    </aside>
  );
}

function DependencyStatus({ item }: { item: CanvasDependencyItem }) {
  let label = '未启用';
  let color = 'bg-amber-50 text-amber-700';
  if (item.presence === 'missing') {
    label = '缺失';
    color = 'bg-rose-50 text-rose-600';
  } else if (item.presence === 'vault_only') {
    label = '安全库待部署';
  } else if (item.enabled) {
    label = '已就绪';
    color = 'bg-emerald-50 text-emerald-700';
  }
  return <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${color}`}>{label}</span>;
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
              社区视图会保留登录状态，并在作品助手中显示前置模组、本地状态与网页订阅入口。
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
