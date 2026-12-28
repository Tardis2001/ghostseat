// The capture for real: a KDE with no screen, its own dialog to pick what to share, and the picture that reaches a viewer.
// Only on Linux with KDE. Usage: node tests/real-screen.mjs, and TEST_WINDOW=1 for a window that changes size
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { privateSession } from './private-session.mjs';

privateSession(import.meta.url, { kde: true, timeout: 90_000 });
const { button, createRoom, joinRoom, openApp, openBrowser, playing, root, run, Server, shots, step } = await import('./support.mjs');
const { fakeMouse } = await import('./fake-mouse.mjs');
const helpers = ['xdg-permission-store', 'xdg-desktop-portal-kde', 'xdg-desktop-portal'].map((n) => spawn(`/usr/libexec/${n}`, { stdio: 'ignore', env: { ...process.env, QT_QPA_PLATFORM: 'wayland' } }));
const WINDOW = process.env.TEST_WINDOW === '1';
// A program with something moving, whose window changes size on its own when asked.
const dir = mkdtempSync(join(tmpdir(), 'ghostseat-real-'));
writeFileSync(join(dir, 'package.json'), '{"name":"moving","main":"m.js"}');
writeFileSync(join(dir, 'm.js'), `const { app, BrowserWindow } = require('electron');
app.whenReady().then(() => { const w = new BrowserWindow({ width: 1000, height: 620, title: 'Moving' });
w.loadURL('data:text/html,<title>Moving</title><body style="margin:0;background:linear-gradient(90deg,red 33%,lime 33% 66%,blue 66%)"><div style="width:80px;height:80px;background:white;animation:m 2s linear infinite"></div><style>@keyframes m{to{transform:translateX(800px)}}</style>');
setTimeout(() => w.setSize(700, 700), ${process.env.TEST_RESIZE_AT ?? 24000}); });`);
const moving = WINDOW ? spawn(createRequire(join(root, 'app/package.json'))('electron'), [dir, '--ozone-platform=wayland', '--no-sandbox', `--user-data-dir=${join(dir, 'p')}`], { stdio: 'ignore' }) : null;
if (WINDOW) await new Promise((r) => setTimeout(r, 4000)); // KDE lists the windows in the order they opened.
const server = await new Server(7873).start();
try {
  await run(async () => {
    const ana = await openApp('ana', { server: server.url, env: { GHOSTSEAT_TEST_IMAGE: '' }, size: [900, 600] });
    await ana.evaluate(() => { window.lines = []; window.ghostseat.onLog((l) => window.lines.push(l)); window.ghostseat.engine.listen((m) => m.ev === 'stats' && (window.fps = m.fps)); });
    const link = await createRoom(ana, 'Ana');
    const bia = await openBrowser('bia');
    await joinRoom(bia, 'Bia', link);
    await button(ana, 'Transmitir').click();
    const box = ana.getByRole('dialog');
    await box.getByText(WINDOW ? 'Janela' : 'Tela inteira', { exact: true }).click();
    await box.getByRole('button', { name: 'Transmitir' }).click();
    // The dialog of KDE opens in the middle of the screen.
    await ana.waitForTimeout(4000);
    if (process.env.TEST_LOOK) spawnSync('spectacle', ['-b', '-n', '-f', '-o', join(shots, 'real-dialog.png')], { timeout: 8000 });
    const mouse = await fakeMouse();
    mouse.move(...(WINDOW ? JSON.parse(process.env.TEST_AT ?? '[780, 400]') : [960, 400]));
    await ana.waitForTimeout(150);
    mouse.down();
    await ana.waitForTimeout(80);
    mouse.up();
    await ana.screenshot({ path: join(shots, 'real-app.png') });
    const live = await playing(bia).then(() => true, () => false);
    await bia.waitForTimeout(4000);
    const nodes = JSON.parse(execFileSync('pw-dump', { maxBuffer: 1 << 26 }));
    for (const n of nodes) if (/^(?:kwin|ghostseat-engine)/.test(n.info?.props?.['node.name'] ?? '') && n.info.params?.Format?.[0]) console.log('  ', n.info.props['node.name'], JSON.stringify(n.info.params.Format[0]));
    console.log(execFileSync('sh', ['-c', process.env.TEST_CARD ?? 'true']).toString());
    console.log(await ana.evaluate(() => window.lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).slice(-8)), 'fps', await ana.evaluate(() => window.fps));
    assert.ok(live, 'the picture did not arrive');
    await bia.screenshot({ path: join(shots, 'real-viewer.png') });
    step(WINDOW ? 'the window reaches the viewer' : 'the real screen reaches the viewer');
    if (WINDOW) {
      /** The columns of a line of the picture, as letters: r, g, b, w (the square) and - (the border). */
      const line = () => bia.evaluate(() => {
        const v = document.querySelector('.tile.stream video');
        const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        [c.canvas.width, c.canvas.height] = [64, 36];
        c.drawImage(v, 0, 0, 64, 36);
        return Array.from({ length: 64 }, (_, x) => { const [r, g, b] = c.getImageData(x, 5, 1, 1).data; return r > 150 && g > 150 && b > 150 ? 'w' : r > 120 ? 'r' : g > 120 ? 'g' : b > 120 ? 'b' : '-'; }).join('');
      });
      const before = await line();
      let after = before;
      for (let i = 0; i < 60 && !/^-{6}/.test(after); i++) await bia.waitForTimeout(500), (after = await line());
      console.log(`   ${before}\n   ${after}`);
      assert.match(after, /^-{6}/, 'the window changed size and the picture did not follow');
      const seen = new Set();
      for (let i = 0; i < 12; i++) await bia.waitForTimeout(150), seen.add(await line());
      console.log('  ', [...seen].slice(0, 6).join('\n   '));
      assert.ok(seen.size > 3, 'the picture stopped after the window changed size');
      step('the window changes size, and the picture follows without stopping');
    }
  }, server);
} finally {
  helpers.forEach((h) => h.kill());
  moving?.kill();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.exit();
