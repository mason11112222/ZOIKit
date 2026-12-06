const { ipcRenderer, webFrame } = require('electron');

const prefix = '--zoikit-canvas-sniff-token=';
const token = process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);

function isCurrentPage(pageUrl) {
  if (pageUrl === window.location.href) return true;
  if (typeof pageUrl !== 'string' || pageUrl.length > 2048) return false;
  try {
    const page = new URL(pageUrl);
    const normalizedPath = (value) => value.replace(/\/$/, '').toLowerCase();
    return page.origin === window.location.origin && !page.username && !page.password
      && normalizedPath(page.pathname) === normalizedPath(window.location.pathname);
  } catch {
    return false;
  }
}

if (token && process.isMainFrame) {
  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const message = event.data;
    if (message?.__zoikitSniff !== token || !isCurrentPage(message.pageUrl)) return;
    if (message.diagnostic && typeof message.diagnostic.event === 'string') {
      const { event, source, rawCount, acceptedCount, droppedReason, keys } = message.diagnostic;
      const limit = (value) => typeof value === 'string' ? value.slice(0, 48) : undefined;
      ipcRenderer.send('zoikit:canvas:sniff-raw', {
        pageUrl: message.pageUrl,
        diagnostic: {
          event: limit(event), source: limit(source), droppedReason: limit(droppedReason),
          rawCount: Number.isInteger(rawCount) ? rawCount : undefined,
          acceptedCount: Number.isInteger(acceptedCount) ? acceptedCount : undefined,
          keys: Array.isArray(keys) ? keys.slice(0, 16).map(limit) : [],
        },
      });
      return;
    }
    if (!Array.isArray(message.dependencies)) return;
    const dependencies = message.dependencies.slice(0, 256).flatMap((item) => {
      const ugcId = Number.isInteger(item?.ugcId) && item.ugcId > 0 && item.ugcId <= 2147483647
        ? item.ugcId : null;
      const slug = typeof item?.slug === 'string' && /^[a-z0-9][a-z0-9_-]{0,255}$/i.test(item.slug)
        ? item.slug.toLowerCase() : null;
      if (!ugcId && !slug) return [];
      return [{
        ugcId,
        ...(slug && { slug }),
        name: typeof item.name === 'string' ? item.name.slice(0, 256) : null,
        url: typeof item.url === 'string' ? item.url.slice(0, 2048) : null,
      }];
    });
    const unavailableCount = Number.isSafeInteger(message.unavailableCount) && message.unavailableCount > 0
      ? Math.min(message.unavailableCount, 10000) : 0;
    const authorName = typeof message.authorName === 'string'
      ? Array.from(message.authorName.replace(/[\p{Cc}\p{Cf}<>]/gu, '').trim()).slice(0, 80).join('').trim()
      : '';
    if (dependencies.length || unavailableCount || authorName) {
      ipcRenderer.send('zoikit:canvas:sniff-raw', { pageUrl: message.pageUrl, dependencies, unavailableCount, authorName });
    }
  });

  const hostname = window.location.hostname;
  if (hostname === 'playinzoi.com' || hostname.endsWith('.playinzoi.com')) {
    const script = ipcRenderer.sendSync('zoikit:canvas:get-sniffer-script');
    if (script) void webFrame.executeJavaScript(script).catch(() => {});
  }
}
