// What the screen tests share: server, apps without a window or sound, and a browser.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron, chromium } from 'playwright-core';

export const root = fileURLToPath(new URL('..', import.meta.url));
// APLICATIVO=path tests the app already packaged.
const packed = process.env.APLICATIVO;
const localElectron = existsSync(join(root, 'app/node_modules')) ? createRequire(join(root, 'app/package.json'))('electron') : packed;
export const shots = join(root, 'testes/registros');
mkdirSync(shots, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'ghostseat-teste-'));
const quiet = ['--mute-audio', ...(process.platform === 'linux' ? [`--ozone-platform=${process.env.OZONE ?? 'headless'}`, '--no-sandbox'] : [])];
const closers = [];

/** A signaling server only for the test. */
export class Server {
  constructor(port) {
    this.port = port;
    this.url = `http://localhost:${port}`;
  }

  async start() {
    this.child = spawn(process.execPath, [join(root, 'server/index.mjs')], { env: { ...process.env, PORT: String(this.port), GHOSTSEAT_DADOS: join(tmp, 'dados') }, stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise((r) => this.child.stdout.once('data', r));
    return this;
  }

  async kill() {
    this.child.kill('SIGKILL');
    await new Promise((r) => this.child.once('exit', r));
  }
}

export const step = (s) => console.log(`✓ ${s}`);

function listen(page, name) {
  page.on('pageerror', (e) => console.log(`[${name}] erro: ${e.message}`));
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && !/Failed to load resource/.test(m.text()) && console.log(`[${name}] ${m.text()}`));
  return page;
}

/** `plain`: always the app from this folder. `installed`: the path of another one. `loud`: plays sound for real. Give it an output nobody hears (PULSE_SINK). */
export async function openApp(name, { server, args = [], size, env = {}, loud = false, plain = false, installed = !plain && packed }) {
  const a = await _electron.launch({ executablePath: installed || localElectron, args: [...(installed ? [] : [join(root, 'app')]), ...quiet.filter((q) => !loud || q !== '--mute-audio'), ...args], env: { ...process.env, GHOSTSEAT_SERVIDOR: server, GHOSTSEAT_PERFIL: join(tmp, name), GHOSTSEAT_IMAGEM_DE_TESTE: 'smpte', ...env } });
  // Close directly: while streaming, the app would ask first.
  closers.push(() => a.evaluate(({ app }) => app.exit(0)).catch(() => {}));
  const page = listen(await a.firstWindow(), name);
  if (size) await a.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), size);
  // On Windows, a.process() is a middleman: the right number is the one the app itself tells.
  page.pid = await a.evaluate(() => process.pid);
  page.resize = (w, h) => a.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [w, h]);
  /** Where the window is, according to the app itself. On Wayland it does not know. */
  page.bounds = () => a.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    const b = w.getBounds();
    return { x: b.x, y: b.y, w: b.width, h: b.height, above: w.isAlwaysOnTop() };
  });
  page.clipboard = () => a.evaluate(({ clipboard }) => clipboard.readText());
  return page;
}

/**
 * Opens an installed app like the menu does, without the Node debugger: that one holds a closing app open.
 * Resolves with its page, reached through the port.
 */
export async function openInstalled(file, port, { env = {}, args = [] } = {}) {
  spawn(file, [`--remote-debugging-port=${port}`, '--mute-audio', ...args], { env: { ...process.env, GHOSTSEAT_IMAGEM_DE_TESTE: 'smpte', ...env }, stdio: 'ignore', detached: true }).unref();
  for (const end = Date.now() + 40_000; Date.now() < end; await new Promise((r) => setTimeout(r, 250))) {
    const remote = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null);
    const page = remote?.contexts()[0]?.pages()[0];
    if (page) return page;
    await remote?.close();
  }
  throw new Error(`${file} did not open`);
}

let browser;
export async function openBrowser(name) {
  if (!browser) {
    browser = await chromium.launch({ executablePath: process.env.NAVEGADOR ?? '/usr/bin/brave-browser', headless: true, args: ['--mute-audio', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
    closers.push(() => browser.close());
  }
  return listen(await (await browser.newContext()).newPage(), name);
}

export const button = (page, name) => page.getByRole('button', { name, exact: true });
/** Confirms the question that appears before something that cannot be undone. */
export const answer = (page, yes) => page.getByRole('dialog').getByRole('button', { name: yes, exact: true }).click();
export const playing = (page, n = 1) => page.waitForFunction((want) => [...document.querySelectorAll('.quadro.tela video')].filter((v) => v.videoWidth > 0 && v.currentTime > 0.5 && getComputedStyle(v).opacity > 0.9).length >= want, n, { timeout: 20_000 });

export async function createRoom(page, name, password) {
  await page.getByLabel('Seu nome').fill(name);
  if (password) {
    await button(page, 'Adicionar senha').click();
    await page.getByLabel(/Senha da sala/).fill(password);
  }
  await button(page, 'Criar sala').click();
  return button(page, 'Copiar link').getAttribute('data-link');
}

export async function joinRoom(page, name, link) {
  await page.goto(link);
  await page.getByLabel('Seu nome').fill(name);
  await button(page, 'Entrar').click();
  await button(page, 'Copiar link').waitFor();
}

/**
 * Each visible button does one thing, anywhere on it: moves the mouse over the whole area, waiting for whatever shows
 * on hover, and checks that the click would always land on it. Returns where it would not.
 */
export async function wholeButtons(page, where = '.barra button, .quadro button, .convite button, .alca button') {
  const bad = [];
  await page.mouse.move(5, 5);
  for (const b of await page.locator(where).all()) {
    if (!(await b.isVisible())) continue;
    const label = await b.getAttribute('aria-label') ?? await b.textContent();
    const box = await b.boundingBox();
    if (!box) continue;
    for (const fx of [0.05, 0.3, 0.5, 0.7, 0.95]) for (const fy of [0.05, 0.3, 0.5, 0.7, 0.95]) {
      // The corners are rounded: there is no button there.
      if (Math.abs(fx - 0.5) > 0.4 && Math.abs(fy - 0.5) > 0.4) continue;
      const [x, y] = [box.x + box.width * fx, box.y + box.height * fy];
      await page.mouse.move(x, y);
      if (fx === 0.05 && fy === 0.3) await page.waitForTimeout(250);
      const hit = await b.evaluate((el, [x, y]) => {
        const top = document.elementFromPoint(x, y);
        return el === top || el.contains(top) ? '' : top?.className || top?.localName || 'nada';
      }, [x, y]);
      if (hit) bad.push(`${label} em ${fx},${fy}: ${hit}`);
    }
  }
  return bad;
}

/** Streams the way a person does. */
export async function share(page, { source = 'Tela inteira', quality = '720p' } = {}) {
  await button(page, 'Transmitir').click();
  const box = page.getByRole('dialog');
  await box.getByText(source, { exact: true }).click();
  await box.locator(`input[name=quality][value^="${quality}"]`).first().check({ force: true });
  await box.getByRole('button', { name: 'Transmitir' }).click();
  await button(page, 'Parar transmissão').waitFor({ timeout: 20_000 });
}

/** Runs the test and cleans everything at the end, pass or fail. */
export async function run(test, ...servers) {
  try {
    await test();
    console.log('\nTudo certo.');
  } catch (e) {
    console.log('\nFalhou:', e.message);
    process.exitCode = 1;
  }
  // An app that already closed does not answer: do not wait forever.
  for (const c of closers.reverse()) await Promise.race([c().catch(() => {}), new Promise((r) => setTimeout(r, 5000))]);
  for (const s of servers) s.child?.kill();
  try {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch {
    // On Windows, a process that is still closing holds the folder. It is temporary.
  }
}
