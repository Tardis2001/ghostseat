// The Flatpak from the first install to the next version: installs from the .flatpakref, brings the settings of
// the AppImage, answers the browser link, finds a new version, swaps and opens again.
// Needs two sites made by packaging/flatpak/build.mjs.
// Everything happens in its own folders and on a screen nobody sees.
// Usage: node testes/flatpak-update.mjs <site of the old version> <site of the new version>
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { join, normalize, resolve } from 'node:path';
import { promisify } from 'node:util';
import { privateSession } from './private-session.mjs';

if (process.argv.length > 3) process.env.GHOSTSEAT_SITES = JSON.stringify(process.argv.slice(2).map((p) => resolve(p)));
privateSession(import.meta.url, { kde: true, timeout: 400_000 });
const { button, createRoom, joinRoom, openApp, openBrowser, openInstalled, root, run, Server, shots, step } = await import('./apoio.mjs');

const [before, after] = JSON.parse(process.env.GHOSTSEAT_SITES);
const { BRAND } = await import('../web/js/brand.mjs');
const ID = BRAND.flatpak;
// Never the synchronous kind: the web server below lives in this same process.
const flatpak = async (...args) => (await promisify(execFile)('flatpak', args)).stdout.trim();
const until = async (what, fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) if (await fn()) return;
  throw new Error(`waited too long: ${what}`);
};

let site = before;
const web = createServer((req, res) => {
  const file = join(site, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  try {
    const body = readFileSync(file);
    // The file to install from points to the real address: here, it points to this server.
    res.writeHead(200).end(file.endsWith('.flatpakref') ? body.toString().replace(/^Url=.*$/m, 'Url=http://localhost:7841/flatpak') : body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(7841);
/** How many windows of the installed app KWin has open. */
function windows() {
  const call = (path, method, ...args) => execFileSync('gdbus', ['call', '--session', '--dest', 'org.kde.KWin', '--object-path', path, '--method', method, ...args]).toString();
  const ids = new Set(call('/WindowsRunner', 'org.kde.krunner1.Match', '').match(/\{[0-9a-f-]{36}\}/g) ?? []);
  return [...ids].filter((id) => call('/KWin', 'org.kde.KWin.getWindowInfo', id).includes(ID)).length;
}
const server = await new Server(7829).start();
const version = (dir) => /release version="([^"]+)"/.exec(execFileSync('sh', ['-c', `flatpak info "${ID}" > /dev/null; cat "$FLATPAK_USER_DIR/app/${ID}/current/active/files/share/metainfo/${ID}.metainfo.xml"`]).toString())?.[1] ?? dir;

await run(async () => {
  // The name someone typed in the AppImage, and the menu entry it made.
  const old = await openApp('old', { server: server.url, env: { GHOSTSEAT_PERFIL: '', XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME }, plain: true });
  await old.evaluate(() => localStorage.setItem('ghostseat.nome', '"Zé"'));
  await old.waitForTimeout(500);
  await old.close();
  await until('settings on disk', () => existsSync(join(process.env.XDG_CONFIG_HOME, BRAND.name, 'Local Storage')));
  await new Promise((r) => setTimeout(r, 1500));
  const entry = join(process.env.XDG_DATA_HOME, 'applications', `${BRAND.slug}.desktop`);
  mkdirSync(join(entry, '..'), { recursive: true });
  writeFileSync(entry, `[Desktop Entry]\nType=Application\nName=${BRAND.name}\nExec="/x/Ghostseat-Linux.AppImage" %u\nStartupWMClass=${BRAND.slug}\n`);

  await flatpak('install', '--user', '-y', '--noninteractive', `http://localhost:7841/${BRAND.slug}.flatpakref`);
  const first = version();
  assert.match(await flatpak('info', '--user', ID), new RegExp(`Version: ${first.replaceAll('.', '\\.')}`));
  step(`installs with one command: ${first}`);

  const app = await openInstalled(join(root, 'testes/in-flatpak.sh'), 9341, { env: { GHOSTSEAT_SERVIDOR: server.url } });
  assert.equal(await app.getByLabel('Seu nome').inputValue(), 'Zé');
  await until('the old menu entry to go', () => !existsSync(entry));
  assert.match(readFileSync(join(process.env.XDG_CONFIG_HOME, 'mimeapps.list'), 'utf8'), new RegExp(`x-scheme-handler/${BRAND.scheme}=${ID}`));
  step('keeps the settings of the AppImage and takes its place in the menu');

  // The link of the browser reaches the copy that is already open.
  const bia = await openBrowser('bia');
  const caio = await openApp('caio', { server: server.url, args: ['--ozone-platform=headless'], plain: true });
  const link = await createRoom(caio, 'Caio');
  spawn('flatpak', ['run', '--user', ID, `${BRAND.scheme}://entrar?${new URLSearchParams({ sala: link, nome: 'Zé' })}`], { stdio: 'ignore' });
  await app.getByText('Zé (você)').waitFor({ timeout: 15_000 });
  assert.equal(windows(), 1, 'a second copy opened its own window');
  await joinRoom(bia, 'Bia', link);
  step('the browser link opens in the copy that is already open');

  // A new version comes out. In the room nothing happens. Outside, it arrives by itself.
  site = after;
  await app.evaluate(() => window.ghostseat.updates.check());
  await app.waitForTimeout(1500);
  assert.equal(await app.evaluate(() => window.ghostseat.updates.get().status === 'downloading'), false);
  await button(app, 'Sair da sala').click();
  await app.getByRole('dialog').getByRole('button', { name: 'Sair' }).click();
  await button(app, 'Configurações').click();
  const box = app.getByRole('dialog');
  await app.waitForTimeout(400); // The opening animation.
  const height = (await box.boundingBox()).height;
  await app.evaluate(() => window.ghostseat.updates.check());
  await box.getByRole('button', { name: 'Reiniciar agora' }).waitFor({ timeout: 90_000 });
  assert.equal((await box.boundingBox()).height, height, 'the settings changed size');
  const second = version();
  await app.screenshot({ path: join(shots, 'update-settings.png') });
  await app.keyboard.press('Escape');
  await app.getByText(`Versão ${second} pronta para uso`).waitFor();
  await app.waitForTimeout(400);
  await app.screenshot({ path: join(shots, 'update-notice.png') });
  assert.notEqual(second, first);
  assert.equal(await app.evaluate(() => window.ghostseat.version), first, 'it must not change under the person');
  step(`finds and downloads ${second}, only outside the room`);

  await app.locator('.novidade').getByRole('button', { name: 'Reiniciar agora' }).click();
  const latest = await flatpak('info', '--user', '--show-commit', ID);
  await until('the new version to open', async () => {
    // Helper processes of the interface also show up as copies of the app.
    const rows = (await flatpak('ps', '--columns=application,commit')).split('\n').filter((l) => l.startsWith(ID));
    return rows.length > 0 && rows.every((r) => latest.startsWith(r.split(/\s+/)[1]));
  }, 30_000).catch(async (e) => {
    console.log(latest, await flatpak('ps', '--columns=instance,pid,application,commit'), execFileSync('sh', ['-c', `ps -eo pid,ppid,etimes,stat,args --forest | grep -i 'ghostseat\\|bwrap' | grep -v grep | cut -c1-140`]).toString());
    throw e;
  });
  await until('its window', () => windows() === 1);
  execFileSync('flatpak', ['kill', ID]);
  step(`restarts by itself as ${second}`);
}, server);
web.close();
process.exit(process.exitCode);
