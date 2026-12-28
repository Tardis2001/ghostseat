// The floating window: it opens at the top right corner of Discord, the person drags and resizes it, and it
// remembers. On Linux, it runs in a separate KDE with no screen: nothing shows on the computer. Discord is an empty
// program with its name. Usage: node tests/floating-window.mjs
import './tmp.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const linux = process.platform === 'linux';
if (linux && !process.env.GHOSTSEAT_TEST_KDE) {
  const has = (c) => spawnSync('sh', ['-c', `command -v ${c}`]).status === 0;
  if (!['kwin_wayland', 'dbus-run-session', 'gdbus'].every(has)) {
    console.log('no KDE here: test skipped');
    process.exit(0);
  }
  const run = mkdtempSync(join(tmpdir(), 'ghostseat-kde-'));
  for (const d of ['config', 'cache']) mkdirSync(join(run, d));
  const env = { ...process.env, GHOSTSEAT_TEST_KDE: '1', XDG_RUNTIME_DIR: run, XDG_CONFIG_HOME: join(run, 'config'), XDG_CACHE_HOME: join(run, 'cache'), WAYLAND_DISPLAY: 'ghostseat-0', XDG_CURRENT_DESKTOP: 'KDE', XDG_SESSION_TYPE: 'wayland', OZONE: 'wayland', KWIN_WAYLAND_NO_PERMISSION_CHECKS: '1' };
  delete env.DISPLAY;
  const script = `env -u WAYLAND_DISPLAY kwin_wayland --virtual --width 1920 --height 1080 --socket ghostseat-0 --no-lockscreen --no-global-shortcuts > "$XDG_RUNTIME_DIR/kwin.log" 2>&1 & k=$!
for i in $(seq 40); do [ -S "$XDG_RUNTIME_DIR/ghostseat-0" ] && break; sleep 0.25; done
"$0" "$1"; r=$?; kill $k; fusermount3 -uz "$XDG_RUNTIME_DIR/doc" 2>/dev/null; exit $r`;
  const r = spawnSync('dbus-run-session', ['--', 'bash', '-c', script, process.execPath, fileURLToPath(import.meta.url)], { env, stdio: ['ignore', 'inherit', process.env.GHOSTSEAT_DEBUG ? 'inherit' : 'ignore'], timeout: 280_000 });
  await new Promise((r) => setTimeout(r, 1000)); // The session services are still closing.
  rmSync(run, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  process.exit(r.status ?? 1);
}

const { button, createRoom, joinRoom, openApp, openBrowser, playing, root, run, Server, share, step, wholeButtons } = await import('./support.mjs');
const { fakeMouse } = await import('./fake-mouse.mjs');

/** The windows as the system sees them. */
function windows() {
  const call = (path, method, ...args) => execFileSync('gdbus', ['call', '--session', '--dest', 'org.kde.KWin', '--object-path', path, '--method', method, ...args]).toString();
  const ids = [...new Set(call('/WindowsRunner', 'org.kde.krunner1.Match', '').match(/\{[0-9a-f-]{36}\}/g) ?? [])];
  return ids.map((id) => {
    const raw = call('/KWin', 'org.kde.KWin.getWindowInfo', id);
    const get = (k) => new RegExp(`'${k}': <(?:\\w+ )?'?([^>']*)'?>`).exec(raw)?.[1];
    return { name: get('resourceClass'), caption: get('caption'), x: Number(get('x')), y: Number(get('y')), w: Number(get('width')), h: Number(get('height')), above: get('keepAbove') === 'true', bare: get('noBorder') === 'true' };
  });
}

const dir = mkdtempSync(join(tmpdir(), 'ghostseat-discord-'));
/** An empty window that the system takes for Discord's. */
function fakeDiscord() {
  if (linux) {
    writeFileSync(join(dir, 'package.json'), '{"name":"discord","main":"m.js"}');
    writeFileSync(join(dir, 'm.js'), `const { app, BrowserWindow } = require('electron');
app.setName('discord'); app.setDesktopName?.('discord.desktop');
app.whenReady().then(() => new BrowserWindow({ width: 1100, height: 700, title: 'Discord' }).loadURL('data:text/html,<title>Discord</title>'));`);
    return spawn(createRequire(join(root, 'app/package.json'))('electron'), [dir, `--ozone-platform=${process.env.OZONE}`, '--no-sandbox', '--mute-audio', `--user-data-dir=${join(dir, 'perfil')}`], { stdio: 'ignore' });
  }
  // On Windows what counts is the name of the program.
  const exe = join(dir, 'Discord.exe');
  copyFileSync(join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'), exe);
  return spawn(exe, ['-NoProfile', '-Command', "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object Windows.Forms.Form; $f.Text = 'Discord'; $f.StartPosition = 'Manual'; $f.Location = '60,40'; $f.Size = '900,600'; [Windows.Forms.Application]::Run($f)"], { stdio: 'ignore' });
}
const discord = fakeDiscord();
const server = await new Server(7825).start();
const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a}, want ${b}`);

try {
  await run(async () => {
    const ana = await openApp('ana', { server: server.url });
    const link = await createRoom(ana, 'Ana');
    const caio = await openApp('caio', { server: server.url, args: ['--ozone-platform=headless'] });
    await caio.getByLabel('Seu nome').fill('Caio');
    await button(caio, 'Entrar em uma sala').click();
    await caio.keyboard.type(link);
    await caio.keyboard.press('Enter');
    await share(caio);
    await playing(ana);
    await ana.waitForTimeout(1500);
    // On Linux the system knows where the windows are. On Windows, each program knows its own.
    const mine = async () => (linux ? windows().find((w) => /ghostseat/i.test(w.name ?? '')) : { bare: true, ...(await ana.bounds()) });
    const chat = async () => {
      if (linux) return windows().find((w) => /discord/i.test(w.name ?? ''));
      // PowerShell takes a while to open the window, more on a busy machine.
      let a;
      for (let i = 0; i < 20 && !a?.found; i++) {
        await ana.waitForTimeout(2000);
        a = await ana.evaluate(() => new Promise((r) => {
          const off = window.ghostseat.engine.listen((m) => m.ev === 'float' && (off(), r(m.float)));
          window.ghostseat.engine.start().then(() => window.ghostseat.engine.send({ op: 'float', float: { on: true } }));
        }));
      }
      assert.ok(a.found, 'did not find the Discord window');
      return a.anchor;
    };
    // Windows counts an invisible border around each window, and there the floating one keeps the title bar.
    const slack = linux ? 2 : 48;
    const before = await mine();
    const d = await chat();
    assert.ok(before && d, 'a window is missing');

    await ana.mouse.move(300, 300);
    await button(ana, 'Ver em grade').click();
    await button(ana, 'Janela flutuante').click();
    await ana.locator('.room.floating').waitFor();
    await ana.waitForTimeout(1500);
    let m = await mine();
    console.log('  floating window:', JSON.stringify(m), 'Discord:', JSON.stringify(d));
    assert.ok(m.above && m.bare, 'it is not on top and without a border');
    near(m.w, 440, slack, 'width');
    near(m.h, 300, slack, 'height');
    near(m.x + m.w, d.x + d.w - 14, linux ? 2 : 12, 'right corner');
    near(m.y, d.y + 58, linux ? 2 : 12, 'height of the top');
    step('the floating window opens on top, at the top right corner of Discord');

    // It is the whole room, small: already on someone's stream, with the same tiles and the same bar.
    assert.equal(await ana.locator('.tile.focus').getAttribute('aria-label'), 'Transmissão de Caio');
    const t0 = await ana.evaluate(() => document.querySelector('.tile.stream video').currentTime);
    for (const name of ['Ligar câmera', 'Sair da sala', 'Ver em grade', 'Restaurar janela', 'Silenciar']) assert.equal(await button(ana, name).isVisible(), true, `missing ${name}`);
    // It is for watching: the rest waits in the large window.
    const extra = () => ana.evaluate(() => [...document.querySelectorAll('.bar [data-floating]')].filter((e) => e.offsetWidth).map((e) => e.getAttribute('aria-label') ?? e.textContent));
    assert.deepEqual(await extra(), []);
    const fits = () => ana.evaluate(() => {
      const out = [];
      const list = [...document.querySelectorAll('.bar button, .handle button, .clock, .tile')].filter((e) => e.offsetWidth && getComputedStyle(e).visibility !== 'hidden');
      for (const e of list) {
        const r = e.getBoundingClientRect();
        if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) out.push(`${e.getAttribute('aria-label')} outside the floating window`);
      }
      const bar = [...document.querySelectorAll('.bar button')].filter((e) => e.offsetWidth).map((e) => [e.getAttribute('aria-label'), e.getBoundingClientRect()]).sort((a, b) => a[1].left - b[1].left);
      for (let i = 1; i < bar.length; i++) if (bar[i][1].left < bar[i - 1][1].right - 1) out.push(`${bar[i][0]} on top of ${bar[i - 1][0]}`);
      return out;
    });
    const shot = (n) => ana.screenshot({ path: join(root, `tests/output/floating-${n}.png`) });
    await shot('watching');
    assert.deepEqual(await fits(), []);
    assert.deepEqual(await wholeButtons(ana), []);
    await ana.locator('.tile.person').click();
    await ana.waitForTimeout(400);
    assert.equal(await ana.locator('.tile.focus').getAttribute('aria-label'), 'Ana (você)');
    await shot('person');
    await button(ana, 'Ver em grade').click();
    await ana.waitForTimeout(400);
    assert.equal(await ana.locator('.tile.focus').count(), 0);
    assert.deepEqual(await fits(), []);
    await shot('grid');
    await button(ana, 'Restaurar janela').click();
    await ana.locator('.room:not(.floating)').waitFor();
    await ana.waitForTimeout(1500);
    await share(ana);
    await ana.locator('.tile.mine.live').waitFor();
    await ana.mouse.move(310, 300);
    await button(ana, 'Janela flutuante').click();
    await ana.locator('.room.floating').waitFor();
    await ana.waitForTimeout(1500);
    assert.deepEqual(await extra(), []);
    assert.deepEqual(await fits(), []);
    assert.deepEqual(await wholeButtons(ana), []);
    await shot('sharing');
    await button(ana, 'Ligar câmera').click();
    await ana.waitForTimeout(500);
    const ask = await ana.getByRole('dialog').evaluate((d) => { const r = d.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; });
    assert.equal(ask, true, 'the camera dialog does not fit');
    await shot('camera');
    await ana.keyboard.press('Escape');
    await ana.waitForTimeout(300);
    assert.equal(await ana.locator('.room.floating').count(), 1, 'closing the question cannot close the floating window');
    step('the whole room fits in the floating window, with the same tiles and buttons');

    // Holding the strip at the top, the window goes with the mouse, and stops when it is let go.
    if (linux) {
      const mouse = await fakeMouse();
      const from = await mine();
      const strip = await ana.locator('.handle').boundingBox();
      const [x, y] = [from.x + strip.x + strip.width / 2, from.y + strip.y + strip.height / 2];
      mouse.move(x, y);
      await ana.waitForTimeout(300);
      mouse.down();
      await ana.waitForTimeout(500);
      for (let i = 1; i <= 20; i++) mouse.move(x - i * 15, y + i * 10), await ana.waitForTimeout(16);
      await ana.waitForTimeout(300);
      const moved = await mine();
      near(moved.x, from.x - 300, 3, 'x while dragging');
      near(moved.y, from.y + 200, 3, 'y while dragging');
      near(moved.w, from.w, 1, 'dragging does not change the size');
      mouse.up();
      await ana.waitForTimeout(400);
      mouse.move(x, y);
      await ana.waitForTimeout(400);
      near((await mine()).x, moved.x, 1, 'let go, it stays');
      mouse.close();
      step('it goes where the mouse takes it, and stays when let go');
    }

    // Growing and shrinking by the corner: at any size, nothing sticks out or overlaps.
    const drag = async (dw, dh) => {
      const g = await ana.locator('.grip').boundingBox();
      await ana.mouse.move(g.x + 9, g.y + 9);
      await ana.mouse.down();
      for (let i = 1; i <= 8; i++) await ana.mouse.move(g.x + 9 + (dw * i) / 8, g.y + 9 + (dh * i) / 8), await ana.waitForTimeout(40);
      await ana.mouse.up();
      await ana.waitForTimeout(500);
      await ana.mouse.move(100, 100);
      return mine();
    };
    m = await drag(160, 60);
    near(m.w, 600, linux ? 12 : 30, 'width after dragging');
    near(m.h, 360, linux ? 12 : 50, 'height after dragging');
    assert.deepEqual(await fits(), []);
    for (const [dw, dh] of [[-180, -80], [-60, -40], [-120, -80]]) {
      m = await drag(dw, dh);
      assert.deepEqual(await fits(), [], `at ${m.w}x${m.h}`);
    }
    near(m.w, 300, linux ? 12 : 30, 'the smallest size');
    await shot('smallest');
    m = await drag(80, 60);

    await button(ana, 'Restaurar janela').click();
    await ana.locator('.room:not(.floating)').waitFor();
    const back = async () => {
      const now = await mine();
      return ['x', 'y', 'w', 'h'].every((k) => Math.abs(now[k] - before[k]) <= 3);
    };
    /** Waits until the window is back and stays there. */
    const settled = async () => {
      for (let i = 0, good = 0; i < 60 && good < 6; i++) {
        good = (await back()) ? good + 1 : 0;
        await ana.waitForTimeout(250);
      }
    };
    await settled();
    const after = await mine();
    console.log('  after:', JSON.stringify(after));
    assert.ok(!after.above && (!linux || !after.bare));
    for (const k of ['x', 'y', 'w', 'h']) near(after[k], before[k], 3, `came back with ${k}`);
    assert.ok((await ana.evaluate(() => document.querySelector('.tile.stream video').currentTime)) > t0 + 1, 'the video stopped');
    step('it resizes by the corner with everything in place, and goes back as it was');

    // In and out many times: it always comes back to the same place and size.
    for (let i = 0; i < 6; i++) {
      await ana.mouse.move(300 + i, 300);
      await button(ana, 'Janela flutuante').click();
      await ana.locator('.room.floating').waitFor();
      await ana.waitForTimeout(i * 120);
      await button(ana, 'Restaurar janela').click();
      await ana.locator('.room:not(.floating)').waitFor();
      await settled();
      assert.ok(await back(), `time ${i + 1}: ${JSON.stringify(await mine())}`);
    }
    step('in and out many times, always back to the same place');

    await ana.mouse.move(310, 310);
    await button(ana, 'Janela flutuante').click();
    await ana.waitForTimeout(1500);
    const again = await mine();
    near(again.w, m.w, 3, 'remembers the size');
    near(again.x, m.x, linux ? 3 : 12, 'remembers the place');
    await ana.keyboard.press('Escape');
    await ana.locator('.room:not(.floating)').waitFor();
    // Without Discord, the corner of the screen counts.
    discord.kill();
    await ana.waitForTimeout(1500);
    await ana.evaluate(() => localStorage.removeItem('ghostseat.floating'));
    await ana.mouse.move(320, 320);
    await button(ana, 'Janela flutuante').click();
    await ana.waitForTimeout(1500);
    const alone = await mine();
    const width = linux ? 1920 : await ana.evaluate(() => screen.availWidth);
    near(alone.x + alone.w, width - 14, linux ? 2 : 12, 'corner of the screen');
    step('it remembers where the person left it, and without Discord it uses the corner of the screen');
  }, server);
} finally {
  discord.kill();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
