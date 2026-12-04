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

/** 桌面端通过 contextBridge 暴露的最小化 IPC API。 */
export interface DesktopApi {
  readonly isDesktop: true;
  readonly platform: string;
  getAppInfo: () => Promise<DesktopAppInfo>;
  getBackendUrl: () => Promise<string>;
  openExternal: (url: string) => Promise<void>;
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
