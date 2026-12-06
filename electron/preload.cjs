const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopApi', Object.freeze({
  isDesktop: true,
  platform: process.platform,
  getAppInfo: () => ipcRenderer.invoke('zoikit:get-app-info'),
  getBackendUrl: () => ipcRenderer.invoke('zoikit:get-backend-url'),
  openExternal: (url) => ipcRenderer.invoke('zoikit:open-external', url),
  downloads: Object.freeze({
    onEvent: (listener) => {
      if (typeof listener !== 'function') return () => {};
      const handler = (_event, downloadEvent) => listener(downloadEvent);
      ipcRenderer.on('zoikit:download:event', handler);
      return () => ipcRenderer.removeListener('zoikit:download:event', handler);
    },
  }),
  canvas: Object.freeze({
    show: (bounds, url) => ipcRenderer.invoke('zoikit:canvas:show', bounds, url),
    hide: () => ipcRenderer.invoke('zoikit:canvas:hide'),
    setBounds: (bounds) => ipcRenderer.invoke('zoikit:canvas:set-bounds', bounds),
    navigate: (url) => ipcRenderer.invoke('zoikit:canvas:navigate', url),
    goBack: () => ipcRenderer.invoke('zoikit:canvas:go-back'),
    goForward: () => ipcRenderer.invoke('zoikit:canvas:go-forward'),
    reload: () => ipcRenderer.invoke('zoikit:canvas:reload'),
    home: () => ipcRenderer.invoke('zoikit:canvas:home'),
    setZoomFactor: (factor) => ipcRenderer.invoke('zoikit:canvas:set-zoom', factor),
    getState: () => ipcRenderer.invoke('zoikit:canvas:get-state'),
    getDependencies: () => ipcRenderer.invoke('zoikit:canvas:get-dependencies'),
    setLoggingEnabled: (enabled) => ipcRenderer.invoke('zoikit:canvas:set-logging-enabled', enabled),
    getLogs: () => ipcRenderer.invoke('zoikit:canvas:get-logs'),
    onDependenciesChange: (listener) => {
      if (typeof listener !== 'function') return () => {};
      const handler = (_event, state) => listener(state);
      ipcRenderer.on('zoikit:canvas:dependencies', handler);
      return () => ipcRenderer.removeListener('zoikit:canvas:dependencies', handler);
    },
    onStateChange: (listener) => {
      if (typeof listener !== 'function') return () => {};
      const handler = (_event, state) => listener(state);
      ipcRenderer.on('zoikit:canvas:state', handler);
      return () => ipcRenderer.removeListener('zoikit:canvas:state', handler);
    },
  }),
}));
