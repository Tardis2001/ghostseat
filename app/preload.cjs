// A única ponte entre as telas e o sistema. As telas não têm acesso a mais nada.
const { contextBridge, ipcRenderer } = require('electron');

const listen = (channel, fn) => {
  const on = (_e, v) => fn(v);
  ipcRenderer.on(channel, on);
  return () => ipcRenderer.off(channel, on);
};

const { server, platform, version } = ipcRenderer.sendSync('config');

contextBridge.exposeInMainWorld('ghostseat', {
  server,
  platform,
  version,
  // Por enquanto só no Linux. O Windows chega na etapa 3.
  canCapture: platform === 'linux',
  setLive: (on) => ipcRenderer.send('live', !!on),
  onClosing: (fn) => listen('closing', fn),
  close: () => ipcRenderer.send('close'),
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
