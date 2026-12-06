/**
 * Electron 桌面端（Phase 4）与 Web 浏览器模式的桥接层。
 *
 * 桌面模式下由 `electron/preload.cjs` 通过 contextBridge 暴露最小化的
 * `window.desktopApi`；Web 模式下该对象不存在，所有工具函数均安全降级，
 * 保证同一份前端产物在两种模式下完全向后兼容。
 */

/** 桌面端应用与后端运行时信息。 */
export interface DesktopAppInfo {
  version: string;
  electronVersion: string;
  chromeVersion: string;
  platform: string;
  backendUrl: string;
  backendManaged: boolean;
}

/** 内置 Canvas `WebContentsView` 在窗口内容坐标系中的位置与尺寸（CSS 像素，整数）。 */
export interface CanvasViewBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 内置 Canvas `WebContentsView` 的当前状态（由主进程推送）。 */
export interface CanvasViewState {
  attached: boolean;
  visible: boolean;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  zoomFactor?: number;
  error: string | null;
}

export interface CanvasSniffedDependency {
  ugcId: number | null;
  slug?: string | null;
  name: string | null;
  url: string | null;
}

export interface CanvasSniffedState {
  canvasId: string | null;
  canvasUrl: string | null;
  title: string;
  authorName?: string;
  dependencies: CanvasSniffedDependency[];
  unavailableCount?: number;
}

export interface CanvasSnifferLogEntry {
  ts: string;
  event: string;
  canvasId: string | null;
  url: string | null;
  source: 'ws' | 'fetch' | 'xhr' | 'dom' | 'cache' | 'main';
  rawCount?: number;
  acceptedCount?: number;
  droppedReason?: string;
  keys?: string[];
  samples?: string[];
}

export interface CanvasSnifferLogs {
  logPath: string;
  entries: CanvasSnifferLogEntry[];
  text: string;
}

/**
 * 内置 Canvas 视图控制 API，与 `electron/preload.cjs` 的 `zoikit:canvas:*` 通道一一对应。
 *
 * 视图采用保活策略：`hide()` 仅从窗口移除而不销毁，再次 `show(bounds)` 可保留
 * 登录态与页面滚动位置。
 */
export interface DesktopCanvasApi {
  show: (bounds: CanvasViewBounds, url?: string) => Promise<CanvasViewState>;
  hide: () => Promise<CanvasViewState>;
  setBounds: (bounds: CanvasViewBounds) => Promise<void>;
  navigate: (url: string) => Promise<CanvasViewState>;
  goBack: () => Promise<CanvasViewState>;
  goForward: () => Promise<CanvasViewState>;
  reload: () => Promise<CanvasViewState>;
  home: () => Promise<CanvasViewState>;
  setZoomFactor?: (factor: number) => Promise<CanvasViewState>;
  getState: () => Promise<CanvasViewState>;
  onStateChange: (listener: (state: CanvasViewState) => void) => () => void;
  getDependencies?: () => Promise<CanvasSniffedState | null>;
  setLoggingEnabled?: (enabled: boolean) => Promise<boolean>;
  getLogs?: () => Promise<CanvasSnifferLogs | null>;
  onDependenciesChange?: (listener: (state: CanvasSniffedState) => void) => () => void;
}

export type DesktopDownloadEvent = { filename: string } & (
  | { type: 'started' | 'ingesting' }
  | { type: 'progress'; receivedBytes: number; totalBytes: number }
  | { type: 'completed'; vaultItemId: string; projectName: string; displayName: string }
  | { type: 'failed'; error: string }
);

export interface DesktopDownloadsApi {
  readonly onEvent: (listener: (event: DesktopDownloadEvent) => void) => () => void;
}

/** 桌面端通过 contextBridge 暴露的最小化 IPC API。 */
export interface DesktopApi {
  readonly isDesktop: true;
  readonly platform: string;
  getAppInfo: () => Promise<DesktopAppInfo>;
  getBackendUrl: () => Promise<string>;
  openExternal: (url: string) => Promise<void>;
  /** 内置 Canvas 视图桥；旧版 preload 可能未注入，调用处需安全判空。 */
  readonly canvas?: DesktopCanvasApi;
  readonly downloads?: DesktopDownloadsApi;
}

declare global {
  interface Window {
    desktopApi?: DesktopApi;
  }
}

/**
 * 安全获取桌面端 API。
 *
 * 仅在浏览器环境且 preload 确实注入并声明为桌面模式时返回对象，
 * 其余情况（Web 模式、SSR、注入不完整）一律返回 `null`。
 */
export function getDesktopApi(): DesktopApi | null {
  if (typeof window === 'undefined') return null;
  const api = window.desktopApi;
  if (!api || api.isDesktop !== true) return null;
  return api;
}

/** 当前是否运行在 Electron 桌面端。 */
export function isDesktop(): boolean {
  return getDesktopApi() !== null;
}

/**
 * 在系统默认浏览器中打开外部链接（桌面端走原生 shell.openExternal，
 * 避免劫持应用主窗口）；Web 模式回退为新标签页打开。
 */
export function openExternalUrl(url: string): Promise<void> {
  const api = getDesktopApi();
  if (api) {
    return api.openExternal(url);
  }
  if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
  return Promise.resolve();
}
