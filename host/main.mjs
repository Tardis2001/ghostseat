// Ghostseat Server: open it and this computer is a signaling server, with the owner's panel in the window. Closing
// the window leaves it running in the tray.
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, Notification, session, shell, Tray } from 'electron';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cleanAddress, Local, reach } from './local.mjs';
import { Tunnel } from './tunnel.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const packed = app.isPackaged;
const base = packed ? process.resourcesPath : join(here, '..');
const load = (...path) => import(pathToFileURL(join(base, ...path)));
/** What comes from the client's folder (host/electron-builder.config.mjs). */
const shared = packed ? 'shared' : 'app';
const { BRAND, SERVER_APP } = await load('web/js/brand.mjs');
const { createApp } = await load('server/src/app.mjs');
const { loadConfig } = await load('server/src/config.mjs');
const { Store } = await load('server/src/store.mjs');
const { host, sandbox } = await load(shared, 'sandbox.mjs');
const { download, Updates } = await load(shared, 'updates.mjs');
const { autostart, updateSource } = await load(shared, 'install.mjs');

const test = process.env.GHOSTSEAT_PROFILE;
app.setName(SERVER_APP.name);
if (sandbox) app.setDesktopName(`${sandbox.id}.desktop`);
if (test) app.setPath('userData', resolve(test));
if (!test && !app.requestSingleInstanceLock()) app.exit(0);

const data = app.getPath('userData');
const store = new Store(join(data, 'settings.json'));
/** `access`: 'here' (only this computer), 'temporary' (a tunnel) or 'domain' (an address of the owner). */
const settings = { port: 7800, access: 'here', domain: '', autostart: false, told: false, ...store.read({}) };
const save = (change) => store.write(Object.assign(settings, change));

/** Without a desktop session to show it in, making a tray icon on Linux brings the whole program down. */
const desktop = process.platform !== 'linux' || /^unix:/.test(process.env.DBUS_SESSION_BUS_ADDRESS ?? '');

/** The language the owner chose or, without a choice, the one of the system. */
const language = () => settings.language || (/^pt\b/i.test(process.env.GHOSTSEAT_TEST_LANG ?? app.getPreferredSystemLanguages()[0] ?? '') ? 'pt' : 'en');
const say = (pt, en) => (language() === 'en' ? en : pt);

let win = null;
let tray = null;
let leaving = false;
let tested = '';
const log = (line) => console.log(line);
const local = new Local({ create: createApp, config: (port) => ({ ...loadConfig({ GHOSTSEAT_DATA_DIR: join(data, 'server') }), port }) });
const tunnel = new Tunnel({ dir: join(data, 'cloudflared'), download, log, onChange: () => {
  tested = '';
  tell();
  follow();
} });

/** Cloudflare gives the address some minutes before it opens for everyone. The window says when it does. */
const FOLLOW_MS = 15_000;
let following = null;
function follow() {
  clearTimeout(following);
  const mine = settings.access === 'temporary' && tunnel.state.address;
  if (!mine || tested === 'ok') return;
  following = setTimeout(async () => {
    const found = await reach(mine, local.boot);
    if (address() !== mine) return;
    if (found === 'ok') {
      tested = found;
      tell();
    } else follow();
  }, FOLLOW_MS);
}

/** The address to give away, or empty while nobody outside can use it. */
const address = () => (settings.access === 'temporary' ? tunnel.state.address : settings.access === 'domain' ? settings.domain : '');
const state = () => ({
  version: app.getVersion(), language: language(), port: local.port, wanted: settings.port, moved: local.moved, access: settings.access, domain: settings.domain, address: address(),
  tunnel: { ...tunnel.state, missing: tunnel.missing }, tested, autostart: settings.autostart,
});
const tell = () => {
  win?.webContents.send('state', state());
  drawTray();
};

// --- the window ---

/** Whoever is at this computer does not type a password. */
async function open() {
  if (!win) createWindow();
  await signIn();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

const page = () => `http://localhost:${local.port}`;

async function signIn() {
  await session.defaultSession.cookies.set({ url: page(), name: 'ghostseat_admin', value: local.session(), path: '/api/admin', httpOnly: true, sameSite: 'strict' });
  if (!win.webContents.getURL().startsWith(`${page()}/`)) await win.loadURL(`${page()}/admin`).catch((e) => log(`panel: ${e.message}`));
}

function createWindow() {
  win = new BrowserWindow({
    title: SERVER_APP.name, width: 980, height: 780, minWidth: 420, minHeight: 420, show: false, backgroundColor: '#101116', autoHideMenuBar: true,
    icon: join(base, 'web/images/icon-512.png'),
    webPreferences: { preload: join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  win.removeMenu();
  win.on('close', (e) => {
    if (leaving) return;
    e.preventDefault();
    win.hide();
    if (settings.told || !desktop) return;
    save({ told: true });
    new Notification({ title: SERVER_APP.name, body: say('O servidor continua em execução. Para encerrar, use o ícone na bandeja do sistema.', 'The server is still running. To stop it, use the icon in the system tray.') }).show();
  });
  win.on('closed', () => (win = null));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  // Changing the language opens the same page again (web/js/i18n.mjs).
  win.webContents.on('will-navigate', (e) => e.url !== `${page()}/admin` && e.preventDefault());
}

function drawTray() {
  if (!tray) return;
  const { people } = local.count();
  tray.setToolTip(`${SERVER_APP.name}: ${people} ${people === 1 ? say('pessoa conectada', 'person connected') : say('pessoas conectadas', 'people connected')}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: say('Abrir painel', 'Open panel'), click: open },
    { label: say('Copiar endereço', 'Copy address'), enabled: !!address(), click: () => clipboard.writeText(address()) },
    { type: 'separator' },
    { label: say('Encerrar servidor', 'Stop server'), click: stop },
  ]));
}

/** Streams go straight from one computer to the other, so they survive this. */
async function stop() {
  const { people } = local.count();
  if (people) {
    const { response } = await dialog.showMessageBox({ type: 'question', title: SERVER_APP.name, message: say('Encerrar o servidor?', 'Stop the server?'), detail: say('Há pessoas conectadas. As transmissões atuais continuam, mas ninguém poderá criar salas nem entrar nelas.', 'There are people connected. Current streams go on, but nobody will be able to create or join rooms.'), buttons: [say('Cancelar', 'Cancel'), say('Encerrar', 'Stop')], defaultId: 0, cancelId: 0 });
    if (response !== 1) return;
  }
  app.quit();
}

// --- settings ---

/** Runs one change at a time: two quick clicks must not start two servers. */
let queue = Promise.resolve();
const inTurn = (run) => (queue = queue.then(run, run));

async function access() {
  tested = '';
  local.outside = settings.access === 'domain';
  if (settings.access === 'temporary') tunnel.start(local.port);
  else tunnel.stop();
  tell();
}

const ours = (e) => e.senderFrame?.url.startsWith(`${page()}/`);
const handle = (channel, run) => ipcMain.handle(channel, (e, ...args) => (ours(e) ? inTurn(() => run(...args)) : null));
ipcMain.on('state', (e) => (e.returnValue = ours(e) ? state() : null));
// It answers at once: the page opens again right after, already asking for the new one.
ipcMain.on('language', (e, id) => {
  if (ours(e) && ['pt', 'en'].includes(id)) save({ language: id });
  drawTray();
  e.returnValue = true;
});
handle('port', async (port) => {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return 'bad_port';
  save({ port });
  await local.start(port);
  await access();
  if (win) await signIn();
  return local.moved ? 'port_taken' : '';
});
handle('access', async (mode, domain) => {
  if (!['here', 'temporary', 'domain'].includes(mode)) return 'bad_access';
  const clean = mode === 'domain' ? cleanAddress(domain) : settings.domain;
  if (clean === null) return 'bad_address';
  save({ access: mode, domain: clean });
  await access();
  return '';
});
handle('test', async () => {
  if (!address()) return '';
  tested = await reach(address(), local.boot);
  tell();
  return tested;
});
handle('autostart', async (on) => {
  await autostart({ app, on, name: SERVER_APP.name, sandbox, host });
  save({ autostart: on });
  tell();
});
ipcMain.on('copy', (e, text) => ours(e) && clipboard.writeText(text));
ipcMain.on('guide', (e) => ours(e) && shell.openExternal(`${BRAND.repo}/blob/main/docs/${say('pt-BR/', '')}hosting.md`));
ipcMain.on('stop', (e) => ours(e) && stop());

// --- updates ---

const updates = new Updates({
  source: updateSource({ app, sandbox, host, brand: BRAND, key: readFileSync(join(base, shared, 'update-key.pub'), 'utf8'), product: 'server' }),
  onChange: (s) => win?.webContents.send('updates', s), log,
});
ipcMain.on('updates', (e) => (e.returnValue = updates.state));
ipcMain.on('updates:check', (e) => ours(e) && updates.check());
ipcMain.on('updates:restart', (e) => ours(e) && restart());

async function restart() {
  // The next version opens the way this one was: in the window or only in the tray.
  save({ hidden: !win?.isVisible() });
  leaving = true;
  await updates.restart();
  app.quit();
}

/** Nobody is using it: the new version comes in by itself. */
const idle = () => updates.state.status === 'ready' && !local.count().rooms && !win?.isFocused() && restart();

// --- life ---

app.on('second-instance', open);
app.on('activate', open);
app.on('window-all-closed', () => {});
app.on('before-quit', () => (leaving = true));
app.on('will-quit', () => {
  tunnel.stop();
  updates.quit();
});

/** Not `await app.whenReady()`: the app is only ready after this file has finished loading. */
async function begin() {
  try {
    await local.start(settings.port);
  } catch (e) {
    dialog.showErrorBox(SERVER_APP.name, `${say('Não foi possível abrir a porta', 'Could not open port')} ${settings.port}. ${e.message}`);
    app.exit(1);
  }
  try {
    if (desktop) tray = new Tray(join(base, 'web/images/tray.png'));
    tray?.on('click', open);
  } catch (e) {
    log(`tray: ${e.message}`);
  }
  access();
  updates.start();
  setInterval(drawTray, 5000);
  setInterval(idle, 30_000);
  const hidden = process.argv.includes('--hidden') || settings.hidden;
  save({ hidden: false });
  if (!hidden) open();
}
app.whenReady().then(begin);
