/**
 * ZOIKit Electron desktop shell (M4.1).
 *
 * - Keeps the native Windows title bar (frame: true) for maximum DPI / drag-region compatibility.
 * - Starts (or reuses) the local FastAPI backend, waits for /api/health, then loads the React frontend.
 * - Exposes a minimal `window.desktopApi` bridge through preload.cjs.
 * - Guarantees the self-spawned backend process tree is killed on every exit path.
 */
import { app, BrowserWindow, ipcMain, session, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BackendManager } from './backend-manager.mjs';
import { CANVAS_PARTITION, CanvasViewManager } from './canvas-view.mjs';
import { CANVAS_LOGS_CHANNEL, CANVAS_SNIFF_RAW_CHANNEL, CANVAS_SNIFF_SCRIPT_CHANNEL } from './canvas-sniffer.mjs';
import { installDownloadInterceptor } from './download-interceptor.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

let mainWindow = null;
let backendManager = null;
let canvasViewManager = null;
let allowedOrigin = null;

app.setName('ZOIKit');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolveIconPath() {
  const unpackedIcoPath = path.join(__dirname.replace('app.asar', 'app.asar.unpacked'), 'assets', 'icon.ico');
  if (fs.existsSync(unpackedIcoPath)) return unpackedIcoPath;
  const icoPath = path.join(__dirname, 'assets', 'icon.ico');
  if (fs.existsSync(icoPath)) return icoPath;
  const pngPath = path.join(projectRoot, 'frontend', 'public', 'logo.png');
  if (fs.existsSync(pngPath)) return pngPath;
  return undefined;
}

function resolveDataDir() {
  const envDir = (process.env.ZOIKIT_DATA_DIR || '').trim();
  if (envDir) return path.resolve(envDir);
  if (!app.isPackaged) return '';

  const portableEnvDir = (process.env.PORTABLE_EXECUTABLE_DIR || '').trim();
  if (portableEnvDir) {
    return path.join(path.resolve(portableEnvDir), 'ZOIKitData');
  }
  const exeDir = path.dirname(process.execPath);
  if (fs.existsSync(path.join(exeDir, 'portable.flag'))) {
    return path.join(exeDir, 'ZOIKitData');
  }
  return app.getPath('userData');
}

function resolveFrontendDistDir() {
  const envDist = (process.env.ZOIKIT_FRONTEND_DIST || '').trim();
  if (envDist) return path.resolve(envDist);
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'frontend-dist');
  }
  return path.join(projectRoot, 'frontend', 'dist');
}

function htmlToDataUrl(html) {
  // Encode as base64 so the data: URL never contains raw '#', '?' or '%' characters.
  return `data:text/html;charset=utf-8;base64,${Buffer.from(html, 'utf8').toString('base64')}`;
}

const BRAND_MARK_HTML = `<div class="mark" aria-hidden="true">
        <svg viewBox="0 0 32 32" width="30" height="30" fill="none">
          <path d="M8 8h16L8 24h16" stroke="#FFFFFF" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </div>`;

const SHARED_STYLE = `
    :root { color-scheme: light; }
    * { box-sizing: border-box; }
    html, body { height: 100%; margin: 0; }
    body {
      background: #FAFAFA;
      color: #18181B;
      font-family: "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", system-ui, -apple-system, sans-serif;
      -webkit-font-smoothing: antialiased;
      display: flex;
      align-items: center;
      justify-content: center;
      user-select: none;
      cursor: default;
    }
    .card {
      background: #FFFFFF;
      border: 1px solid rgba(228, 228, 231, 0.9);
      border-radius: 16px;
      box-shadow: 0 1px 2px rgba(24, 24, 27, 0.04), 0 10px 30px rgba(24, 24, 27, 0.05);
      padding: 36px 40px 32px;
      width: min(520px, calc(100vw - 48px));
      text-align: center;
    }
    .mark {
      width: 52px; height: 52px;
      margin: 0 auto 18px;
      border-radius: 14px;
      background: #18181B;
      display: flex; align-items: center; justify-content: center;
    }
    .brand { font-size: 22px; font-weight: 600; letter-spacing: -0.01em; }
    .hint { margin-top: 6px; font-size: 13px; color: #71717A; }
    .spinner {
      width: 18px; height: 18px; margin: 22px auto 0;
      border-radius: 999px;
      border: 2px solid #E4E4E7;
      border-top-color: #18181B;
      animation: spin 0.9s linear infinite;
    }
    @keyframes spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .spinner { animation: none; border-top-color: #A1A1AA; } }
`;

function buildSplashDataUrl() {
  const html = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'" />
    <title>ZOIKit</title>
    <style>${SHARED_STYLE}</style>
  </head>
  <body>
    <main class="card" role="status" aria-live="polite">
      ${BRAND_MARK_HTML}
      <div class="brand">ZOIKit</div>
      <div class="hint">正在启动本地服务...</div>
      <div class="spinner"></div>
    </main>
  </body>
</html>`;
  return htmlToDataUrl(html);
}

function buildErrorDataUrl(title, detail) {
  const safeTitle = escapeHtml(title || '发生错误');
  const safeDetail = escapeHtml(detail || '未提供详细信息。');
  const html = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'" />
    <title>ZOIKit — 启动失败</title>
    <style>
      ${SHARED_STYLE}
      body { align-items: flex-start; padding: 48px 24px; overflow: auto; }
      .card { text-align: left; width: min(760px, calc(100vw - 48px)); }
      .mark { margin: 0 0 18px; }
      .badge {
        display: inline-block; margin-bottom: 12px;
        padding: 2px 10px; border-radius: 999px;
        background: #FFF1F2; color: #E11D48;
        font-size: 12px; font-weight: 500;
      }
      .title { font-size: 18px; font-weight: 600; line-height: 1.45; }
      .detail {
        margin: 14px 0 0; padding: 14px 16px;
        background: #FAFAFA; border: 1px solid #E4E4E7; border-radius: 10px;
        color: #3F3F46; font-size: 13px; line-height: 1.6;
        white-space: pre-wrap; word-break: break-word;
        user-select: text; cursor: text;
        font-family: "Cascadia Mono", Consolas, "Microsoft YaHei UI", monospace;
        max-height: 52vh; overflow: auto;
      }
      .foot { margin-top: 16px; font-size: 12px; color: #A1A1AA; }
    </style>
  </head>
  <body>
    <main class="card" role="alert">
      ${BRAND_MARK_HTML}
      <div><span class="badge">启动失败</span></div>
      <div class="title">${safeTitle}</div>
      <pre class="detail">${safeDetail}</pre>
      <div class="foot">请修正上述问题后重新启动 ZOIKit。</div>
    </main>
  </body>
</html>`;
  return htmlToDataUrl(html);
}

function isOpenableExternalUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function originOf(url) {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------

function createMainWindow() {
  const win = new BrowserWindow({
    frame: true,
    autoHideMenuBar: true,
    title: 'ZOIKit',
    backgroundColor: '#FAFAFA',
    width: 1360,
    height: 880,
    minWidth: 1024,
    minHeight: 680,
    show: true,
    icon: resolveIconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.setMenuBarVisibility(false);

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isOpenableExternalUrl(url)) {
      shell.openExternal(url).catch((error) => console.error('[shell] openExternal failed:', url, error));
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (typeof url === 'string' && url.startsWith('data:')) return;
    const targetOrigin = originOf(url);
    if (!targetOrigin) return;
    if (allowedOrigin && targetOrigin === allowedOrigin) return;
    if (targetOrigin === originOf(win.webContents.getURL())) return;
    if (isOpenableExternalUrl(url)) {
      event.preventDefault();
      shell.openExternal(url).catch((error) => console.error('[shell] openExternal failed:', url, error));
    }
  });

  win.on('closed', () => {
    try {
      canvasViewManager?.destroy();
    } catch (error) {
      console.error('[canvas] destroy failed:', error);
    }
    canvasViewManager = null;
    if (mainWindow === win) mainWindow = null;
  });

  mainWindow = win;
  return win;
}

function focusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
}

// ---------------------------------------------------------------------------
// Lifecycle cleanup — never leave zombie Python processes behind
// ---------------------------------------------------------------------------

function stopBackendQuietly() {
  try {
    backendManager?.stopSync();
  } catch (error) {
    console.error('[backend] stopSync failed:', error);
  }
}

app.on('before-quit', stopBackendQuietly);
app.on('will-quit', stopBackendQuietly);
app.on('window-all-closed', () => {
  stopBackendQuietly();
  app.quit();
});
process.on('exit', stopBackendQuietly);
process.on('SIGINT', () => {
  stopBackendQuietly();
  app.quit();
});
process.on('SIGTERM', () => {
  stopBackendQuietly();
  app.quit();
});
process.on('uncaughtException', (error) => {
  console.error('[main] uncaughtException:', error);
  stopBackendQuietly();
  process.exitCode = 1;
});

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------

async function bootstrap() {
  const win = createMainWindow();
  await win.loadURL(buildSplashDataUrl());

  const pkgPath = path.join(__dirname, 'package.json');
  let version = app.getVersion();
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    if (pkg?.version) version = pkg.version;
  } catch (error) {
    console.warn('[main] 无法读取 electron/package.json 版本号，回退到 app.getVersion():', error?.message);
  }

  const dataDir = resolveDataDir();
  const frontendDistDir = resolveFrontendDistDir();

  backendManager = new BackendManager({
    projectRoot,
    defaultPort: Number(process.env.ZOIKIT_PORT || 18849),
    packaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    dataDir,
    frontendDistDir,
  });

  let backendInfo;
  try {
    backendInfo = await backendManager.start({
      reuseExisting: !app.isPackaged && process.env.ZOIKIT_FORCE_SPAWN !== '1',
    });
  } catch (error) {
    console.error('[main] 本地服务启动失败:', error);
    const detail = [error?.message || String(error), '', '最近日志：', ...backendManager.recentLogs.slice(-20)].join('\n');
    if (!win.isDestroyed()) {
      await win.loadURL(buildErrorDataUrl('无法启动本地服务（Python 后端）', detail));
    }
    return;
  }

  if (win.isDestroyed()) return;
  const disposeDownloadInterceptor = installDownloadInterceptor({
    webSession: session.fromPartition(CANVAS_PARTITION),
    mainWindow: win,
    backendUrl: backendInfo.url,
    tempRootDir: path.join(app.getPath('temp'), 'zoikit-downloads'),
  });
  win.once('closed', disposeDownloadInterceptor);

  ipcMain.handle('zoikit:get-app-info', () => ({
    version,
    electronVersion: process.versions.electron,
    chromeVersion: process.versions.chrome,
    platform: process.platform,
    backendUrl: backendInfo.url,
    backendManaged: backendInfo.managed,
  }));

  ipcMain.handle('zoikit:get-backend-url', () => backendInfo.url);

  ipcMain.handle('zoikit:open-external', async (_event, url) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error('无效的外部链接。');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('仅允许打开 http: 或 https: 链接。');
    }
    await shell.openExternal(url);
  });

  // ---- M4.2 Canvas community WebContentsView bridge ----
  canvasViewManager = new CanvasViewManager({ mainWindow: win });

  ipcMain.handle('zoikit:canvas:show', async (_event, bounds, url) =>
    canvasViewManager.show(bounds, url)
  );
  ipcMain.handle('zoikit:canvas:hide', async () => canvasViewManager.hide());
  ipcMain.handle('zoikit:canvas:set-bounds', async (_event, bounds) => {
    canvasViewManager.setBounds(bounds);
    return canvasViewManager.getState();
  });
  ipcMain.handle('zoikit:canvas:navigate', async (_event, url) => canvasViewManager.navigate(url));
  ipcMain.handle('zoikit:canvas:go-back', async () => canvasViewManager.goBack());
  ipcMain.handle('zoikit:canvas:go-forward', async () => canvasViewManager.goForward());
  ipcMain.handle('zoikit:canvas:reload', async () => canvasViewManager.reload());
  ipcMain.handle('zoikit:canvas:home', async () => canvasViewManager.home());
  ipcMain.handle('zoikit:canvas:set-zoom', async (_event, factor) => canvasViewManager.setZoomFactor(factor));
  ipcMain.handle('zoikit:canvas:get-state', async () => canvasViewManager.getState());
  ipcMain.handle('zoikit:canvas:get-dependencies', (event) =>
    event.sender === win.webContents ? canvasViewManager?.getDependencies() : null
  );
  ipcMain.handle('zoikit:canvas:set-logging-enabled', (event, enabled) =>
    event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame
      ? canvasViewManager?.setLoggingEnabled(enabled === true) ?? false : false
  );
  ipcMain.handle(CANVAS_LOGS_CHANNEL, (event) =>
    event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame
      ? canvasViewManager?.getLogs() ?? null : null
  );
  ipcMain.on(CANVAS_SNIFF_RAW_CHANNEL, (event, payload) => canvasViewManager?.acceptSniff(event, payload));
  ipcMain.on(CANVAS_SNIFF_SCRIPT_CHANNEL, (event) => {
    event.returnValue = canvasViewManager?.getSnifferScript(event) ?? '';
  });

  const devUrl = (process.env.ZOIKIT_DEV_URL || '').trim();
  const targetUrl = devUrl || backendInfo.url;
  allowedOrigin = originOf(targetUrl);

  if (win.isDestroyed()) return;

  if (!devUrl) {
    const indexPath = path.join(frontendDistDir, 'index.html');
    if (!fs.existsSync(indexPath)) {
      const detail = [
        `未找到前端构建产物：${indexPath}`,
        '',
        app.isPackaged
          ? '应用安装包文件不完整，请重新下载或重新安装 ZOIKit。'
          : '请先在 frontend 目录执行 pnpm run build，或直接运行项目根目录的 start-desktop.bat。',
        '',
        `本地服务已启动：${backendInfo.url}`,
        `进程托管模式：${backendInfo.managed ? '自启动' : '复用现有'}`,
      ].join('\n');
      await win.loadURL(buildErrorDataUrl('未找到前端构建产物 index.html', detail));
      return;
    }
  }

  try {
    await win.webContents.session.clearCache().catch(() => {});
    await win.loadURL(targetUrl);
  } catch (error) {
    console.error('[main] 加载主界面失败:', targetUrl, error);
    const detail = [
      `目标地址：${targetUrl}`,
      `错误信息：${error?.message || error}`,
      '',
      `本地服务：${backendInfo.url}`,
      '',
      '最近日志：',
      ...backendManager.recentLogs.slice(-20),
    ].join('\n');
    await win.loadURL(buildErrorDataUrl('无法加载 ZOIKit 主界面', detail));
    return;
  }

  // ---- Automation smoke-test hook (CI / command line verification) ----
  const smokeRaw = (process.env.ZOIKIT_SMOKE_TEST_MS || '').trim();
  const smokeMs = Number(smokeRaw);
  if (/^\d+$/.test(smokeRaw) && Number.isSafeInteger(smokeMs) && smokeMs > 0) {
    let hasApi = false;
    let pageTitle = '';
    try {
      const probe = await win.webContents.executeJavaScript(
        '({ hasApi: window.desktopApi?.isDesktop === true, title: document.title })',
        true
      );
      hasApi = probe?.hasApi === true;
      pageTitle = typeof probe?.title === 'string' ? probe.title : '';
    } catch (error) {
      console.error('[smoke] executeJavaScript failed:', error);
    }
    console.log(
      `ZOIKIT_SMOKE_OK backend=${backendInfo.url} managed=${backendInfo.managed} desktopApi=${hasApi}`
    );
    if (pageTitle) console.log(`ZOIKIT_SMOKE_TITLE ${pageTitle}`);

    if (process.env.ZOIKIT_SMOKE_CANVAS === '1') {
      try {
        const canvasProbe = await win.webContents.executeJavaScript(
          `(async () => {
            const api = window.desktopApi?.canvas;
            if (!api) return { ok: false, reason: 'desktopApi.canvas missing' };
            const smokeUrl = 'data:text/html,<h1>CanvasSmoke</h1>';
            const shown = await api.show({ x: 240, y: 120, width: 800, height: 500 }, smokeUrl);
            const hidden = await api.hide();
            const state = await api.getState();
            return {
              ok: true,
              shown,
              hidden,
              state,
              keptAlive: Boolean(state && state.attached === true && state.visible === false),
            };
          })()`,
          true
        );
        const shown = canvasProbe?.shown || null;
        const hidden = canvasProbe?.hidden || null;
        const keptAlive = canvasProbe?.keptAlive === true;
        const passed =
          canvasProbe?.ok === true &&
          shown?.attached === true &&
          shown?.visible === true &&
          hidden?.attached === true &&
          hidden?.visible === false &&
          keptAlive;
        console.log(
          `ZOIKIT_SMOKE_CANVAS_OK attached=${shown?.attached} visibleAfterShow=${shown?.visible} visibleAfterHide=${hidden?.visible} keptAlive=${keptAlive} passed=${passed}`
        );
      } catch (error) {
        console.error('[smoke] canvas probe failed:', error);
        console.log(
          'ZOIKIT_SMOKE_CANVAS_OK attached=false visibleAfterShow=false visibleAfterHide=false keptAlive=false passed=false'
        );
      }
    }

    setTimeout(() => {
      app.quit();
    }, smokeMs);
  }
}

// Single-instance lock: focus the existing window instead of starting a second backend.
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

app.on('second-instance', () => {
  focusMainWindow();
});

app.whenReady().then(() => {
  bootstrap().catch((error) => {
    console.error('[main] bootstrap failed:', error);
    stopBackendQuietly();
    app.quit();
  });
});
