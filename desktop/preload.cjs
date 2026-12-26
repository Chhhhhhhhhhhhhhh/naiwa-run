'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('NaiwaDesktop', {
  platform: 'desktop',
  getInfo: () => ipcRenderer.invoke('naiwa:info'),
  getUpdateState: () => ipcRenderer.invoke('naiwa:update:get-state'),
  checkForUpdates: () => ipcRenderer.invoke('naiwa:update:check'),
  downloadUpdate: () => ipcRenderer.invoke('naiwa:update:download'),
  quitAndInstall: () => ipcRenderer.invoke('naiwa:update:quit-and-install'),
  setAutoDownload: (enabled) => ipcRenderer.invoke('naiwa:update:set-auto-download', enabled),
  onUpdateEvent: (callback) => {
    const listener = (_event, snapshot) => {
      if (typeof callback === 'function') callback(snapshot);
    };
    ipcRenderer.on('naiwa:update:event', listener);
    return () => {
      ipcRenderer.removeListener('naiwa:update:event', listener);
    };
  },
  saveTextFile: (payload) => ipcRenderer.invoke('naiwa:save-text-file', payload),
  openExternal: (url) => ipcRenderer.invoke('naiwa:open-external', url),
});
