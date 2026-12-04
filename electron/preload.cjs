const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopApi', Object.freeze({
  isDesktop: true,
  platform: process.platform,
  getAppInfo: () => ipcRenderer.invoke('zoikit:get-app-info'),
  getBackendUrl: () => ipcRenderer.invoke('zoikit:get-backend-url'),
  openExternal: (url) => ipcRenderer.invoke('zoikit:open-external', url),
}));
