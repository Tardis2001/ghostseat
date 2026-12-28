// The versions published as files (Windows installer and AppImage) from one version to the next: a signed
// list on a local server, the download, "restart now", and "later", which installs when the app closes.
// Usage: node tests/file-update.mjs <old installer or AppImage> <new one>
import './tmp.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { privateSession } from './private-session.mjs';

const windows = process.platform === 'win32';
if (windows && !process.env.CI) {
  console.log('this installs over the Ghostseat of this computer: only on a test machine');
  process.exit(0);
}
if (process.argv.length > 3) process.env.GHOSTSEAT_FILES = JSON.stringify(process.argv.slice(2, 4).map((p) => resolve(p)));
// On Linux the app that opens again by itself needs a screen nobody sees.
if (!windows) privateSession(import.meta.url, { kde: true, timeout: 300_000 });
const { button, openInstalled, root, run, Server, shots, step } = await import('./support.mjs');

const [before, after] = JSON.parse(process.env.GHOSTSEAT_FILES);
const dir = mkdtempSync(join(tmpdir(), 'ghostseat-files-'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn, ms = 60_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(300)) if (await fn()) return;
  throw new Error(`waited too long: ${what}`);
};

// The release: the new file and its list, signed by a key made for this test.
const site = join(dir, 'site');
mkdirSync(site);
copyFileSync(after, join(site, basename(after)));
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
execFileSync(process.execPath, [join(root, 'packaging/sign-update.mjs'), '99.0.0', site], { env: { ...process.env, GHOSTSEAT_UPDATE_ONLY: process.platform, GHOSTSEAT_UPDATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }) } });
const web = createServer((req, res) => {
  const file = join(site, basename(req.url));
  if (existsSync(file)) res.end(readFileSync(file));
  else res.writeHead(404).end();
}).listen(7842);
const server = await new Server(7843).start();

const home = windows ? join(process.env.LOCALAPPDATA, 'Programs', 'ghostseat') : join(dir, 'My apps');
const app = join(home, windows ? 'Ghostseat.exe' : 'Ghostseat (1).AppImage');
const env = { GHOSTSEAT_UPDATE_FEED: 'http://localhost:7842', GHOSTSEAT_UPDATE_KEY: publicKey.export({ type: 'spki', format: 'pem' }) };

/**
 * The copies opened by this test. On Linux, only the ones with a port of this test in the arguments: the person
 * may have their own open.
 */
function copies() {
  if (windows) return [...execFileSync('tasklist', ['/FO', 'CSV', '/NH']).toString().matchAll(/^"Ghostseat\.exe","(\d+)"/gim)].map((m) => Number(m[1]));
  const read = (pid, f) => {
    try {
      return readFileSync(`/proc/${pid}/${f}`, 'latin1');
    } catch {
      return '';
    }
  };
  return readdirSync('/proc').filter((pid) => /^\d+$/.test(pid) && read(pid, 'comm').trim() === 'ghostseat' && /--remote-debugging-port=935\d/.test(read(pid, 'cmdline'))).map(Number);
}
function closeCopies() {
  for (const pid of copies()) {
    try {
      process.kill(pid);
    } catch {
      // Already gone with its parent.
    }
  }
}
async function install() {
  if (windows) execFileSync(before, ['/S']);
  else {
    mkdirSync(home, { recursive: true });
    rmSync(app, { force: true });
    copyFileSync(before, app);
    chmodSync(app, 0o755);
  }
  await wait(1500);
}
let port = 9350;
/** A new port each time: the copy that opens again by itself repeats the arguments. */
const open = (extra = env) => openInstalled(app, port++, { args: windows ? [] : ['--ozone-platform=wayland', '--no-sandbox'], env: { GHOSTSEAT_SERVER: server.url, GHOSTSEAT_PROFILE: join(dir, 'profile'), ...extra } });
const version = (page) => page.evaluate(() => window.ghostseat.version);
const ready = (page) => page.getByText('Versão 99.0.0 pronta para uso').waitFor({ timeout: 90_000 });

await run(async () => {
  await install();
  let page = await open();
  const first = await version(page);
  assert.notEqual(first, '99.0.0');
  await ready(page);
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(shots, 'update-files.png') });
  const old = copies();
  await button(page, 'Reiniciar agora').click();
  await until('the old one to close and the new one to open by itself', () => {
    const now = copies();
    return now.length > 0 && !now.some((p) => old.includes(p));
  }, 120_000);
  await wait(3000);
  assert.ok(copies().length > 0, 'the new one closed right away');
  closeCopies();
  await wait(1500);
  page = await open({});
  assert.equal(await version(page), '99.0.0');
  await page.close();
  step(`restart now: ${first} → 99.0.0, and the app opens again`);

  await wait(1500);
  await install();
  page = await open();
  assert.equal(await version(page), first);
  await ready(page);
  await button(page, 'Depois').click();
  assert.equal(await page.getByText('pronta para uso').isVisible(), false);
  assert.equal(await version(page), first, 'it must not change under the person');
  await page.close();
  await wait(windows ? 20_000 : 1500);
  assert.deepEqual(copies(), [], 'closing must not open it again');
  page = await open({});
  assert.equal(await version(page), '99.0.0');
  await page.close();
  step('later: installed when the app closes');
}, server);
web.close();
try {
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
} catch {
  // Windows may still hold a file. The folder is temporary.
}
process.exit(process.exitCode);
