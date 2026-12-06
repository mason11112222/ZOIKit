const { ipcRenderer, webFrame } = require('electron');

const prefix = '--zoikit-canvas-sniff-token=';
const token = process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);

if (token && process.isMainFrame) {
  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const message = event.data;
    if (message?.__zoikitSniff !== token || message.pageUrl !== window.location.href
      || !Array.isArray(message.dependencies)) return;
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
    if (dependencies.length) {
      ipcRenderer.send('zoikit:canvas:sniff-raw', { pageUrl: message.pageUrl, dependencies });
    }
  });

  const hostname = window.location.hostname;
  if (hostname === 'playinzoi.com' || hostname.endsWith('.playinzoi.com')) {
    const script = ipcRenderer.sendSync('zoikit:canvas:get-sniffer-script');
    if (script) void webFrame.executeJavaScript(script).catch(() => {});
  }
}
