// The bridge of the server app: only for the panel this same app serves (host/main.mjs checks who is asking).
const { contextBridge, ipcRenderer } = require('electron');

const listen = (channel, fn) => {
  const on = (_e, v) => fn(v);
  ipcRenderer.on(channel, on);
  return () => ipcRenderer.off(channel, on);
};

contextBridge.exposeInMainWorld('ghostseatHost', {
  get: () => ipcRenderer.sendSync('state'),
  listen: (fn) => listen('state', fn),
  setPort: (port) => ipcRenderer.invoke('port', port),
  setAccess: (mode, domain) => ipcRenderer.invoke('access', mode, domain),
  setLanguage: (id) => ipcRenderer.sendSync('language', String(id)),
  test: () => ipcRenderer.invoke('test'),
  setAutostart: (on) => ipcRenderer.invoke('autostart', on === true),
  copy: (text) => ipcRenderer.send('copy', String(text)),
  guide: () => ipcRenderer.send('guide'),
  stop: () => ipcRenderer.send('stop'),
});

const updates = {
  get: () => ipcRenderer.sendSync('updates'),
  check: () => ipcRenderer.send('updates:check'),
  restart: () => ipcRenderer.send('updates:restart'),
  listen: (fn) => listen('updates', fn),
};
contextBridge.exposeInMainWorld('ghostseatUpdates', updates);
