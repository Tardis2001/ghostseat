// The only bridge between the interface and the system. The interface has access to nothing else.
const { contextBridge, ipcRenderer } = require('electron');

const listen = (channel, fn) => {
  const on = (_e, v) => fn(v);
  ipcRenderer.on(channel, on);
  return () => ipcRenderer.off(channel, on);
};

const { server, platform, version, memMB, system } = ipcRenderer.sendSync('config');

contextBridge.exposeInMainWorld('ghostseat', {
  server,
  platform,
  version,
  /** The language of the system, and the one the interface is in (web/js/i18n.mjs). */
  system,
  setLanguage: (id) => ipcRenderer.send('language', String(id)),
  /** The memory of this computer. */
  memMB,
  /** On Linux the list of windows belongs to the system. On Windows it is ours. */
  ownPicker: platform === 'win32',
  sources: () => ipcRenderer.invoke('sources'),
  watchUsage: (on) => ipcRenderer.send('usage', !!on),
  onUsage: (fn) => listen('usage', fn),
  onLog: (fn) => listen('log', fn),
  openRepo: () => ipcRenderer.invoke('repo'),
  setLive: (on) => ipcRenderer.send('live', !!on),
  onClosing: (fn) => listen('closing', fn),
  close: () => ipcRenderer.send('close'),
  /** This computer, as a hash that is different for each server (app/device.mjs). */
  device: (base) => ipcRenderer.sendSync('device', String(base)),
  /** Copies a text. `swapCopy` trades it for another one, if it is still what was copied last. */
  copy: (text) => ipcRenderer.invoke('copy', String(text)),
  swapCopy: (from, to) => ipcRenderer.invoke('copy', String(to), String(from)),
  /** The log file of this computer. `broken` is the session before, when the app did not close as it should. */
  log: {
    add: (line) => ipcRenderer.send('log:add', String(line)),
    broken: () => ipcRenderer.sendSync('log:broken'),
    export: () => ipcRenderer.invoke('log:export'),
  },
  /** In a room, updates wait. */
  setRoom: (on) => ipcRenderer.send('room', !!on),
  updates: {
    get: () => ipcRenderer.sendSync('updates'),
    check: () => ipcRenderer.send('updates:check'),
    restart: () => ipcRenderer.send('updates:restart'),
    listen: (fn) => listen('updates', fn),
  },
  /** The floating window. When turned off, returns where it was. */
  mini: (want) => ipcRenderer.invoke('mini', want),
  miniSize: (w, h) => ipcRenderer.send('mini-size', w, h),
  engine: {
    start: () => ipcRenderer.invoke('engine:start'),
    send: (m) => ipcRenderer.send('engine:send', m),
    stop: () => ipcRenderer.send('engine:stop'),
    listen: (fn) => listen('engine', fn),
  },
  /** Opened by a ghostseat:// link, with the app closed or already open. */
  onLink: (fn) => {
    const off = listen('link', fn);
    ipcRenderer.send('link:ready');
    return off;
  },
});
