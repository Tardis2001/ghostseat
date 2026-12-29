// The own preview: small, on from the start, and paused while the app is entirely behind another window, like a game in full
// screen. The stream goes on for the others. On Linux, it runs in a separate KDE with no screen.
// Usage: node tests/covered.mjs
import './tmp.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { privateSession } from './private-session.mjs';

const linux = process.platform === 'linux';
if (linux) privateSession(import.meta.url, { kde: true, timeout: 200_000 });
const { button, createRoom, joinRoom, openApp, openBrowser, playing, root, run, Server, share, step } = await import('./support.mjs');

const dir = mkdtempSync(join(tmpdir(), 'ghostseat-cover-'));
/** Another program with a window over the whole screen, or over a part of it. */
function cover(whole) {
  if (linux) {
    writeFileSync(join(dir, 'package.json'), '{"name":"game","main":"m.js"}');
    writeFileSync(join(dir, 'm.js'), `const { app, BrowserWindow } = require('electron');
app.whenReady().then(() => new BrowserWindow({ width: 300, height: 200, fullscreen: ${whole} }).loadURL('data:text/html,<title>Game</title>'));`);
    return spawn(createRequire(join(root, 'app/package.json'))('electron'), [dir, `--ozone-platform=${process.env.OZONE}`, '--no-sandbox', '--mute-audio', `--user-data-dir=${join(dir, `profile-${whole}`)}`], { stdio: 'ignore' });
  }
  const place = whole ? "$f.WindowState = 'Maximized'" : "$f.Size = '300,200'";
  return spawn('powershell.exe', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms; $f = New-Object Windows.Forms.Form; $f.Text = 'Game'; $f.FormBorderStyle = 'None'; ${place}; $f.TopMost = $true; [Windows.Forms.Application]::Run($f)`], { stdio: 'ignore' });
}

const server = await new Server(7826).start();
const others = [];
try {
  await run(async () => {
    const ana = await openApp('ana', { server: server.url, size: [900, 640] });
    const link = await createRoom(ana, 'Ana');
    const bia = await openBrowser('bia');
    await joinRoom(bia, 'Bia', link);
    await share(ana, { quality: '1080p' });
    await playing(bia);
    const preview = () => ana.evaluate(() => {
      const v = document.querySelector('.tile.mine video');
      return v.srcObject ? v.videoHeight : 0;
    });
    const until = async (what, want) => {
      for (let i = 0; i < 100; i++) {
        if (want(await preview())) return;
        await ana.waitForTimeout(200);
      }
      assert.fail(`${what}: the preview is at ${await preview()}`);
    };
    await until('at the start', (h) => h > 0);
    await ana.waitForTimeout(3000);
    const height = await preview();
    console.log('  the preview has', height, 'lines');
    assert.ok(height <= 1080 && height >= 480);
    step('the preview is on from the start');

    others.push(cover(false));
    await ana.waitForTimeout(6000);
    assert.ok((await preview()) > 0, 'a small window over the app paused it');
    others.pop().kill();
    step('a window over a part of the app does not pause it');

    others.push(cover(true));
    await until('covered', (h) => h === 0);
    const at = () => bia.evaluate(() => document.querySelector('.tile.stream video').currentTime);
    const before = await at();
    await bia.waitForTimeout(2000);
    assert.ok((await at()) > before + 1, 'the stream stopped for the others');
    step('behind a window in full screen it pauses, and the others go on watching');

    others.pop().kill();
    await until('uncovered', (h) => h > 0);
    step('it comes back by itself');
  }, server);
} finally {
  for (const p of others) p.kill();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
