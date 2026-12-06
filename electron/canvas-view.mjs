/**
 * ZOIKit Electron desktop shell — M4.2 Canvas community view.
 *
 * Embeds https://canvas.playinzoi.com in a native `WebContentsView` layered above the
 * React renderer, using a persistent session ('persist:inzoi-web') so the Canvas login
 * survives app restarts. OAuth / Steam / CurseForge style popups are allowed to open as
 * child windows sharing the same session; anything else is handed to the system browser.
 *
 * The view is NEVER destroyed on hide() — it stays attached and only toggles visibility so
 * login sessions, scroll position and in-page JS state survive tab switching.
 */
import { WebContentsView, app, session, shell } from 'electron';
import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CANVAS_DEPS_CHANNEL,
  buildMainWorldSnifferScript,
  extractCanvasId,
  isInzoiUrl,
  matchesCanvasSniff,
  mergeDependencySnapshot,
} from './canvas-sniffer.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const CANVAS_HOME_URL = 'https://canvas.playinzoi.com';
export const CANVAS_PARTITION = 'persist:inzoi-web';
export const STATE_CHANNEL = 'zoikit:canvas:state';
const LOG_LIMIT = 200;
const LOG_FILE_BYTES = 1024 * 1024;
const DIAGNOSTIC_SOURCES = new Map([
  ['route-change', 'dom'], ['dom-scan', 'dom'], ['dom-response', 'dom'],
  ['ws-frame', 'ws'], ['fetch-response', 'fetch'], ['xhr-response', 'xhr'], ['cache-hit', 'cache'],
]);
// Report recognized schema keys. Unknown keys may themselves contain user data.
const DIAGNOSTIC_KEYS = new Set([
  'data', 'result', 'payload', 'body', 'items', 'list', 'creation', 'creations', 'gallery',
  'id', 'canvasId', 'creationId', 'galleryNo', 'referer', 'sourceId', 'recommendations',
  'relatedCreations', 'mods', 'usedMods', 'modInfo', 'modList', 'dependencies', 'status',
].map((key) => key.toLowerCase()));

/** Hosts (or suffixes) whose popups must stay inside an Electron window for OAuth/SSO to work. */
const AUTH_OR_INZOI_HOST_SUFFIXES = [
  'playinzoi.com',
  'krafton.com',
  'accounts.google.com',
  'steamcommunity.com',
  'steampowered.com',
  'store.steampowered.com',
  'curseforge.com',
  'overwolf.com',
  'appleid.apple.com',
  'login.microsoftonline.com',
  'login.live.com',
  'discord.com',
  'epicgames.com',
  'twitch.tv',
];

/** Pathname fragments that indicate a login / OAuth flow even on an otherwise external host. */
const AUTH_PATH_FRAGMENTS = ['login', 'signin', 'oauth', 'auth'];

function hostMatchesSuffix(hostname, suffix) {
  return hostname === suffix || hostname.endsWith(`.${suffix}`);
}

/**
 * Strip Electron / app tokens from the Chromium user agent so sites treat us as plain desktop Chrome.
 */
export function buildCleanUserAgent(rawUa) {
  const base = typeof rawUa === 'string' && rawUa.trim() ? rawUa : '';
  if (!base) return '';
  return base
    .replace(/\s*Electron\/[^\s]+/gi, '')
    .replace(/\s*ZOIKit\/[^\s]+/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeBounds(bounds) {
  return {
    x: Math.max(0, Math.round(Number(bounds?.x) || 0)),
    y: Math.max(0, Math.round(Number(bounds?.y) || 0)),
    width: Math.max(0, Math.round(Number(bounds?.width) || 0)),
    height: Math.max(0, Math.round(Number(bounds?.height) || 0)),
  };
}

export function isHttpUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isLoadableUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'about:' ||
      parsed.protocol === 'data:'
    );
  } catch {
    return false;
  }
}

export function isAuthOrInzoiPopup(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  const hostname = (parsed.hostname || '').toLowerCase();
  const pathname = (parsed.pathname || '').toLowerCase();
  if (hostname) {
    for (const suffix of AUTH_OR_INZOI_HOST_SUFFIXES) {
      if (hostMatchesSuffix(hostname, suffix)) return true;
    }
  }
  for (const fragment of AUTH_PATH_FRAGMENTS) {
    if (pathname.includes(fragment)) return true;
  }
  return false;
}

export class CanvasViewManager {
  constructor({ mainWindow, logger = console } = {}) {
    this.mainWindow = mainWindow;
    this.logger = logger;
    this.view = null;
    this.attached = false;
    this.visible = false;
    this.loading = false;
    this.error = null;
    this.zoomFactor = 1.0;
    this.lastBounds = { x: 0, y: 0, width: 0, height: 0 };
    this.cleanUa = '';
    this.webSession = null;
    this.dependencies = mergeDependencySnapshot(null, {});
    this.sniffToken = randomUUID();
    this.sniffScript = buildMainWorldSnifferScript(this.sniffToken);
    this.logPath = path.join(app.getPath('userData'), 'logs', 'canvas-sniffer.log');
    this.loggingEnabled = false;
    this.logEntries = [];
    this.pendingLogLines = [];
    this.writingLogs = false;
    this.lastPageDiagnostic = new Map();
  }

  getDependencies() {
    return this.dependencies;
  }

  setLoggingEnabled(enabled) {
    this.loggingEnabled = Boolean(enabled);
    if (!this.loggingEnabled) {
      this.pendingLogLines.length = 0;
      this.lastPageDiagnostic.clear();
    }
    return this.loggingEnabled;
  }

  getLogs() {
    if (!this.loggingEnabled) return null;
    const entries = [...this.logEntries];
    return { logPath: this.logPath, entries, text: entries.map((entry) => JSON.stringify(entry)).join('\n') };
  }

  _log(event, url, fields = {}) {
    if (!this.loggingEnabled) return;
    const canvasId = extractCanvasId(url);
    const entry = {
      ts: new Date().toISOString(), event, canvasId,
      url: canvasId ? new URL(url).origin + new URL(url).pathname : null,
      source: 'main', ...fields,
    };
    this.logEntries.push(entry);
    if (this.logEntries.length > LOG_LIMIT) this.logEntries.shift();
    this.pendingLogLines.push(JSON.stringify(entry) + '\n');
    if (this.pendingLogLines.length > LOG_LIMIT) this.pendingLogLines.shift();
    if (!this.writingLogs) void this._flushLogs();
  }

  async _flushLogs() {
    this.writingLogs = true;
    try {
      await mkdir(path.dirname(this.logPath), { recursive: true });
      let size = await stat(this.logPath).then((file) => file.size, (error) => {
        if (error.code === 'ENOENT') return 0;
        throw error;
      });
      while (this.loggingEnabled && this.pendingLogLines.length) {
        const batch = this.pendingLogLines.splice(0).join('');
        const bytes = Buffer.byteLength(batch);
        if (size + bytes > LOG_FILE_BYTES) {
          await writeFile(this.logPath, batch);
          size = bytes;
        } else {
          await appendFile(this.logPath, batch);
          size += bytes;
        }
      }
    } catch (error) {
      this.logger?.warn?.('[canvas] diagnostic log write failed:', error?.code);
    } finally {
      this.writingLogs = false;
    }
  }

  _updateDependencies(dependencies = [], reset = false, unavailableCount = 0, authorName = '') {
    const contents = this.view?.webContents;
    if (!contents || contents.isDestroyed()) return;
    const canvasUrl = contents.getURL();
    const next = mergeDependencySnapshot(reset ? null : this.dependencies, {
      canvasId: extractCanvasId(canvasUrl),
      canvasUrl,
      title: contents.getTitle(),
      dependencies,
      unavailableCount,
      authorName,
    });
    if (JSON.stringify(next) === JSON.stringify(this.dependencies)) return;
    this.dependencies = next;
    this._log('deps-updated', canvasUrl, { acceptedCount: next.dependencies.length });
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send(CANVAS_DEPS_CHANNEL, next);
    }
  }

  acceptSniff(event, payload) {
    const contents = this.view?.webContents;
    if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame) return;
    const url = contents.getURL();
    if (payload?.diagnostic) {
      if (!this.loggingEnabled) return;
      const { event: name, rawCount, acceptedCount, droppedReason, keys } = payload.diagnostic;
      const source = DIAGNOSTIC_SOURCES.get(name);
      const canvasId = extractCanvasId(url);
      if (!source || !isInzoiUrl(url) || canvasId !== extractCanvasId(payload.pageUrl)) return;
      const now = Date.now();
      const previous = this.lastPageDiagnostic.get(name);
      if (previous?.canvasId === canvasId && now - previous.now < 200) return;
      this.lastPageDiagnostic.set(name, { canvasId, now });
      const count = (value) => Number.isInteger(value) && value >= 0 ? Math.min(value, 10000) : undefined;
      const safeKeys = Array.isArray(keys) ? keys.slice(0, 16).map((key) =>
        typeof key === 'string' && DIAGNOSTIC_KEYS.has(key.toLowerCase()) ? key.toLowerCase() : '(other)') : [];
      this._log(name, url, {
        source, rawCount: count(rawCount), acceptedCount: count(acceptedCount),
        droppedReason: ['no-current-dependencies', 'unmatched-text'].includes(droppedReason) ? droppedReason : undefined,
        ...(safeKeys.length && { keys: safeKeys }),
      });
      return;
    }
    if (!matchesCanvasSniff(url, payload?.pageUrl) || !Array.isArray(payload.dependencies)) {
      this._log('drop-sniff', url, { droppedReason: 'route-mismatch-or-invalid-snapshot' });
      return;
    }
    const accepted = mergeDependencySnapshot(null, {
      canvasId: extractCanvasId(url), dependencies: payload.dependencies.slice(0, 256),
    }).dependencies;
    this._log('accept-sniff', url, {
      rawCount: Math.min(payload.dependencies.length, 256), acceptedCount: accepted.length,
      samples: accepted.flatMap(({ slug }) => slug && slug.length <= 80 ? [slug] : []).slice(0, 5),
    });
    this._updateDependencies(accepted, false, payload.unavailableCount, payload.authorName);
  }

  getSnifferScript(event) {
    const contents = this.view?.webContents;
    if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame) return '';
    return this.sniffScript;
  }

  getState() {
    const webContents = this.view?.webContents;
    return {
      attached: this.attached,
      visible: this.visible,
      url: webContents?.getURL() || '',
      title: webContents?.getTitle() || '',
      loading: this.loading,
      canGoBack: Boolean(webContents?.navigationHistory?.canGoBack?.() ?? webContents?.canGoBack?.()),
      canGoForward: Boolean(webContents?.navigationHistory?.canGoForward?.() ?? webContents?.canGoForward?.()),
      zoomFactor: this.zoomFactor,
      error: this.error,
    };
  }

  _emitState() {
    try {
      if (this.mainWindow && !this.mainWindow.isDestroyed()) {
        this.mainWindow.webContents.send(STATE_CHANNEL, this.getState());
      }
    } catch (error) {
      this.logger?.warn?.('[canvas] failed to emit state:', error?.message || error);
    }
  }

  _ensureView() {
    if (this.view) return this.view;

    const webSession = session.fromPartition(CANVAS_PARTITION);
    this.webSession = webSession;

    // Override the session-level UA so every window / subframe of this partition reports Chrome.
    const rawUa = webSession.getUserAgent();
    this.cleanUa = buildCleanUserAgent(rawUa);
    webSession.setUserAgent(this.cleanUa || rawUa);

    const view = new WebContentsView({
      webPreferences: {
        session: webSession,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        preload: path.join(__dirname, 'canvas-preload.cjs'),
        additionalArguments: ['--zoikit-canvas-sniff-token=' + this.sniffToken],
      },
    });

    view.setBackgroundColor('#FFFFFF');
    view.webContents.setUserAgent(this.cleanUa || rawUa);

    view.webContents.setWindowOpenHandler(({ url }) => {
      if (!isHttpUrl(url)) return { action: 'deny' };
      if (isAuthOrInzoiPopup(url)) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            parent: this.mainWindow,
            width: 520,
            height: 700,
            autoHideMenuBar: true,
            frame: true,
            webPreferences: {
              session: webSession,
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true,
            },
          },
        };
      }
      shell.openExternal(url).catch(() => {});
      return { action: 'deny' };
    });

    view.webContents.on('did-create-window', (childWin) => {
      try {
        childWin.setMenuBarVisibility(false);
      } catch {}
      try {
        childWin.webContents.setUserAgent(this.cleanUa || rawUa);
      } catch {}
    });

    view.webContents.on('did-start-loading', () => {
      this.loading = true;
      this.error = null;
      this._emitState();
    });
    view.webContents.on('did-stop-loading', () => {
      this.loading = false;
      this._emitState();
    });
    const injectSniffer = (reset = false) => {
      this._updateDependencies([], reset);
      if (isInzoiUrl(view.webContents.getURL())) {
        void view.webContents.executeJavaScript(this.sniffScript).catch(() => {});
      }
    };
    view.webContents.on('dom-ready', () => {
      try {
        view.webContents.setZoomFactor(this.zoomFactor);
      } catch {}
      injectSniffer();
    });
    view.webContents.on('before-input-event', (event, input) => {
      if (!(input.control || input.meta) || input.type !== 'keyDown') return;
      if (input.key === '=' || input.key === '+') {
        event.preventDefault();
        this.setZoomFactor(this.zoomFactor + 0.1);
      } else if (input.key === '-' || input.key === '_') {
        event.preventDefault();
        this.setZoomFactor(this.zoomFactor - 0.1);
      } else if (input.key === '0') {
        event.preventDefault();
        this.setZoomFactor(1.0);
      }
    });
    view.webContents.on('did-navigate', () => {
      this._log('navigate', view.webContents.getURL());
      injectSniffer(true);
      this._emitState();
    });
    view.webContents.on('did-navigate-in-page', (_event, _url, isMainFrame) => {
      if (!isMainFrame) return;
      this._log('did-navigate-in-page', view.webContents.getURL());
      // Preserve a snapshot already accepted for the new creation. Re-running the
      // installed script also replays any snapshot IPC received before getURL caught up.
      injectSniffer();
      this._emitState();
    });
    view.webContents.on('page-title-updated', () => {
      this._updateDependencies();
      this._emitState();
    });
    view.webContents.on('did-fail-load', (event, errorCode, errorDescription, _validatedURL, isMainFrame) => {
      // Never stomp a canvas that is still usable just because an iframe 404'd, and ignore
      // ERR_ABORTED (-3) produced by rapid redirects or user-initiated cancellations.
      if (!isMainFrame || errorCode === -3) return;
      this.error = `页面加载失败 (${errorCode}): ${errorDescription}`;
      this.loading = false;
      this._emitState();
    });

    this.view = view;
    view.setVisible(false);
    this.visible = false;

    try {
      this.mainWindow.contentView.addChildView(view);
      this.attached = true;
    } catch (error) {
      this.logger?.error?.('[canvas] addChildView failed:', error?.message || error);
      this.attached = false;
    }

    return view;
  }

  async show(bounds, url) {
    const view = this._ensureView();

    this.lastBounds = normalizeBounds(bounds);
    view.setBounds(this.lastBounds);

    const currentUrl = view.webContents.getURL();
    const requested = typeof url === 'string' ? url.trim() : '';
    if (requested && isLoadableUrl(requested) && requested !== currentUrl) {
      view.webContents.loadURL(requested).catch((error) => {
        this.logger?.warn?.('[canvas] loadURL failed:', requested, error?.message || error);
      });
    } else if (!currentUrl && !requested) {
      view.webContents.loadURL(CANVAS_HOME_URL).catch((error) => {
        this.logger?.warn?.('[canvas] loadURL failed:', CANVAS_HOME_URL, error?.message || error);
      });
    }

    view.setVisible(true);
    this.visible = true;
    this._emitState();
    return this.getState();
  }

  hide() {
    // Do NOT destroy the view: keeping it alive preserves the persistent login session and page state.
    if (this.view) {
      this.view.setVisible(false);
    }
    this.visible = false;
    this._emitState();
    return this.getState();
  }

  setBounds(bounds) {
    this.lastBounds = normalizeBounds(bounds);
    if (this.view) {
      this.view.setBounds(this.lastBounds);
    }
  }

  async navigate(url) {
    if (typeof url !== 'string' || !isLoadableUrl(url)) {
      throw new Error('仅允许访问 http:、https:、about: 或 data: 地址。');
    }
    const view = this._ensureView();
    view.webContents.loadURL(url).catch((error) => {
      this.logger?.warn?.('[canvas] loadURL failed:', url, error?.message || error);
    });
    return this.getState();
  }

  goBack() {
    const webContents = this.view?.webContents;
    const history = webContents?.navigationHistory;
    try {
      if (history && typeof history.canGoBack === 'function' && history.canGoBack()) {
        history.goBack();
      } else if (typeof webContents?.canGoBack === 'function' && webContents.canGoBack()) {
        webContents.goBack();
      }
    } catch (error) {
      this.logger?.warn?.('[canvas] goBack failed:', error?.message || error);
    }
    return this.getState();
  }

  goForward() {
    const webContents = this.view?.webContents;
    const history = webContents?.navigationHistory;
    try {
      if (history && typeof history.canGoForward === 'function' && history.canGoForward()) {
        history.goForward();
      } else if (typeof webContents?.canGoForward === 'function' && webContents.canGoForward()) {
        webContents.goForward();
      }
    } catch (error) {
      this.logger?.warn?.('[canvas] goForward failed:', error?.message || error);
    }
    return this.getState();
  }

  reload() {
    try {
      this.view?.webContents?.reload();
    } catch (error) {
      this.logger?.warn?.('[canvas] reload failed:', error?.message || error);
    }
    return this.getState();
  }

  setZoomFactor(factor) {
    const num = Number(factor);
    const clamped = Number.isFinite(num) ? Math.min(1.5, Math.max(0.5, num)) : 1.0;
    this.zoomFactor = Math.round(clamped * 100) / 100;
    try {
      this.view?.webContents?.setZoomFactor(this.zoomFactor);
    } catch (error) {
      this.logger?.warn?.('[canvas] setZoomFactor failed:', error?.message || error);
    }
    this._emitState();
    return this.getState();
  }

  home() {
    try {
      this.view?.webContents?.loadURL(CANVAS_HOME_URL).catch((error) => {
        this.logger?.warn?.('[canvas] loadURL failed:', CANVAS_HOME_URL, error?.message || error);
      });
    } catch (error) {
      this.logger?.warn?.('[canvas] home failed:', error?.message || error);
    }
    return this.getState();
  }

  destroy() {
    // Only called when the main window is closing — the view cannot outlive its parent.
    if (this.view) {
      try {
        this.mainWindow?.contentView?.removeChildView(this.view);
      } catch {}
      try {
        this.view.webContents.close();
      } catch {}
      this.view = null;
      this.attached = false;
      this.visible = false;
    }
  }
}
