// A única ponte entre as telas e o sistema. As telas não têm acesso a mais nada.
const { contextBridge, ipcRenderer } = require('electron');

const listen = (channel, fn) => {
  const on = (_e, v) => fn(v);
  ipcRenderer.on(channel, on);
  return () => ipcRenderer.off(channel, on);
};

const { server, platform, version, memMB } = ipcRenderer.sendSync('config');

contextBridge.exposeInMainWorld('ghostseat', {
  server,
  platform,
  version,
  /** A memória deste computador. */
  memMB,
  /** No Linux a lista de janelas é do sistema. No Windows é nossa. */
  ownPicker: platform === 'win32',
  sources: () => ipcRenderer.invoke('sources'),
  protect: (on) => ipcRenderer.send('protect', !!on),
  watchUsage: (on) => ipcRenderer.send('usage', !!on),
  onUsage: (fn) => listen('usage', fn),
  onLog: (fn) => listen('log', fn),
  openRepo: () => ipcRenderer.invoke('repo'),
  setLive: (on) => ipcRenderer.send('live', !!on),
  onClosing: (fn) => listen('closing', fn),
  close: () => ipcRenderer.send('close'),
  /** In a room, updates wait. */
  setRoom: (on) => ipcRenderer.send('room', !!on),
  updates: {
    get: () => ipcRenderer.sendSync('updates'),
    check: () => ipcRenderer.send('updates:check'),
    restart: () => ipcRenderer.send('updates:restart'),
    listen: (fn) => listen('updates', fn),
  },
  /** A janelinha por cima das outras. Devolve onde ela estava, ao desligar. */
  mini: (want) => ipcRenderer.invoke('mini', want),
  miniSize: (w, h) => ipcRenderer.send('mini-size', w, h),
  engine: {
    start: () => ipcRenderer.invoke('engine:start'),
    send: (m) => ipcRenderer.send('engine:send', m),
    stop: () => ipcRenderer.send('engine:stop'),
    listen: (fn) => listen('engine', fn),
  },
  /** Abriu pelo atalho ghostseat://, com o aplicativo fechado ou já aberto. */
  onLink: (fn) => {
    const off = listen('link', fn);
    ipcRenderer.send('link:ready');
    return off;
  },
});
