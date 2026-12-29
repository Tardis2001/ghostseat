// Settings: the profiles, the limits and the automatic reduction, without the video stopping.
// Uso: node tests/settings.mjs
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { button, createRoom, joinRoom, openApp, openBrowser, playing, run, Server, share, shots, step } from './support.mjs';

const server = await new Server(7815).start();
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('ghostseat.performance')));
const size = (page) => page.evaluate(() => document.querySelector('.tile.stream video')?.videoHeight);

await run(async () => {
  const ana = await openApp('ana', { server: server.url, size: [1280, 860], env: { GHOSTSEAT_TEST_USAGE: '5' } });
  // Settings saved by versions up to 0.5, under the old names, are still there after the update.
  const kept = await ana.evaluate(async () => {
    const old = { nome: 'leve', desempenho: { mode: 'personalizado' }, personalizado: { memMB: 700, maxWatch: 'leve' }, sons: false, 'janelinha-sala': { w: 500 } }; // english-ok
    for (const [k, v] of Object.entries(old)) localStorage.setItem(`ghostseat.${k}`, JSON.stringify(v));
    await import('/js/ui/dom.mjs?again');
    const all = Object.fromEntries(Object.entries(localStorage).map(([k, v]) => [k.replace('ghostseat.', ''), JSON.parse(v)]));
    localStorage.clear();
    return all;
  });
  assert.deepEqual(kept, { name: 'leve', performance: { mode: 'custom' }, custom: { memMB: 700, maxWatch: 'light' }, sounds: false, floating: { w: 500 } }); // english-ok
  step('settings saved under the old names move to the new ones');

  const ready = () => ana.waitForTimeout(350); // The opening or closing animation.
  await button(ana, 'Configurações').click();
  const box = ana.getByRole('dialog');
  const shows = (name) => box.getByLabel(name, { exact: true }).getAttribute('aria-valuetext');
  const slide = async (name, ...keys) => {
    await box.getByLabel(name, { exact: true }).focus();
    for (const k of keys) await ana.keyboard.press(k);
  };
  assert.deepEqual([await shows('Taxa de bits'), await shows('Uso do computador')], ['Automático', 'Equilíbrio']);
  await box.getByText('Avançado', { exact: true }).click();
  await ready();
  // One side never touches the other.
  await slide('Taxa de bits', 'End');
  await slide('Uso do computador', 'Home');
  assert.deepEqual([await shows('Taxa de bits'), await shows('Uso do computador'), await shows('Aviso de uso da RAM')], ['Alto', 'Economia', '600 MB']);
  await box.getByText('A transmissão fica em até 720p 30 FPS.').waitFor();
  assert.deepEqual(await stored(ana), { mode: 'light', level: 'high', uploadMbps: 0, maxWatch: 'normal', gpu: true });
  // By keyboard: touching any detail becomes the person's own.
  await slide('Aviso de uso da RAM', 'Home');
  assert.deepEqual([await shows('Aviso de uso da RAM'), await shows('Uso do computador'), await shows('Taxa de bits')], ['450 MB', 'Personalizado', 'Alto'], 'the safe minimum');
  await box.getByText(/^Em uso: [\d.,]+ MB$/).waitFor({ timeout: 8000 });
  await slide('Uso do computador', 'ArrowLeft');
  assert.deepEqual([await shows('Uso do computador'), await shows('Aviso de uso da RAM')], ['Desempenho', '2.000 MB']);
  // Going to the own choice opens the details, and starts from what was loaded just before.
  await box.getByText('Avançado', { exact: true }).click();
  assert.equal(await box.locator('.advanced').evaluate((d) => d.open), false);
  await slide('Uso do computador', 'End');
  assert.equal(await box.locator('.advanced').evaluate((d) => d.open), true, 'the details did not open');
  await ready();
  assert.deepEqual([await shows('Uso do computador'), await shows('Aviso de uso da RAM')], ['Personalizado', '2.000 MB']);
  await slide('Aviso de uso da RAM', 'Home');
  assert.equal(await box.locator('.medidor, input[type=number]').count(), 0);
  step('the stream and the computer apart, safe minimum, current use, and any detail becomes the own choice');

  // Everything in the same column, at any width, with nothing sticking out.
  for (const [w, h] of [[1280, 900], [760, 900], [560, 800], [480, 700]]) {
    await ana.resize(w, h);
    await ready();
    const lines = await box.evaluate((d) => {
      const r = (e) => e.getBoundingClientRect();
      const rows = [...d.querySelectorAll('.rows .row')];
      const ends = (sel, side) => [...new Set(rows.flatMap((x) => [...x.querySelectorAll(sel)]).map((e) => Math.round(r(e)[side])))];
      return { rows: rows.length, names: ends('.what', 'left'), cells: ends('.row-control', 'left'), rights: ends('.row-control', 'right'), sliders: ends('input[type=range]', 'left').concat(ends('input[type=range]', 'right')), over: d.scrollWidth - d.clientWidth, inside: r(d).left >= 0 && r(d).right <= innerWidth };
    });
    assert.equal(lines.rows, 8);
    assert.deepEqual([lines.names.length, lines.cells.length, lines.rights.length, lines.sliders.length], [1, 1, 1, 2], `misaligned at ${w}: ${JSON.stringify(lines)}`);
    assert.ok(lines.over <= 0 && lines.inside, `sticking out at ${w}`);
    await box.getByText('Ao assistir', { exact: true }).scrollIntoViewIfNeeded();
    await ana.screenshot({ path: join(shots, `settings-${w}.png`) });
    await box.getByText('Aceleração de hardware').scrollIntoViewIfNeeded();
    await ana.screenshot({ path: join(shots, `settings-${w}-bottom.png`) });
  }
  await ana.resize(1280, 860);
  step('Advanced is aligned at any width');

  // Every dialog closes smoothly, whatever the way, and the answer does not wait for it.
  await ana.evaluate(() => {
    document.addEventListener('close', (e) => {
      const seen = (window.leaving = []);
      const look = () => {
        if (!e.target.isConnected) return seen.push('gone');
        const c = getComputedStyle(e.target);
        seen.push(c.display === 'none' ? 'hidden' : Number(c.opacity));
        requestAnimationFrame(look);
      };
      look();
    }, true);
  });
  const closing = async (how, name) => {
    await how();
    await ana.waitForFunction(() => window.leaving?.at(-1) === 'gone', null, { timeout: 3000 });
    const seen = await ana.evaluate(() => { const l = window.leaving; window.leaving = null; return l; });
    const mid = seen.filter((v) => typeof v === 'number' && v > 0.02 && v < 0.98);
    assert.ok(mid.length >= 2 && mid.every((v, i) => !i || v <= mid[i - 1]), `${name}: ${JSON.stringify(seen)}`);
  };
  const again = async () => (await button(ana, 'Configurações').click(), await ready());
  await closing(() => box.getByRole('button', { name: 'Fechar' }).click(), 'by the X');
  await again();
  await closing(() => ana.keyboard.press('Escape'), 'by Esc');
  await again();
  await closing(() => ana.mouse.click(5, 400), 'by clicking outside');
  await ana.emulateMedia({ reducedMotion: 'reduce' });
  await again();
  await ana.keyboard.press('Escape');
  await ana.waitForTimeout(60);
  assert.equal(await ana.evaluate(() => { const d = document.querySelector('.dialog'); return !d || getComputedStyle(d).display === 'none'; }), true, 'whoever asked for less motion does not wait');
  await ana.emulateMedia({ reducedMotion: 'no-preference' });
  step('every dialog closes smoothly, except for who asked for no motion');

  // Over the CPU the person set: it says so, and changes nothing until they ask.
  await ana.evaluate(() => localStorage.setItem('ghostseat.performance', JSON.stringify({ cpuPct: 4, memMB: 450 })));
  await ana.evaluate(() => localStorage.setItem('ghostseat.bitrate', JSON.stringify({ '1080p60': 3 })));
  const link = await createRoom(ana, 'Ana');
  const bia = await openBrowser('bia');
  await joinRoom(bia, 'Bia', link);
  await ana.evaluate(() => { window.kbps = 0; window.ghostseat.engine.listen((m) => m.ev === 'stats' && (window.kbps = m.kbps)); });
  await share(ana, { quality: '1080p' });
  await playing(bia);
  await bia.waitForTimeout(1500);
  const rated = await ana.evaluate(() => window.kbps);
  assert.ok(rated > 0 && rated <= 3000, `the chosen bitrate is a ceiling: ${rated}`);
  // Without a graphics card, as on GitHub's machines, the stream already starts at 720p.
  const first = await size(bia);
  await bia.waitForTimeout(30_000);
  assert.equal(await size(bia), first, 'it reduced by itself');
  await playing(bia);
  step('over the limits of the person, nothing changes by itself');

  await ana.mouse.move(300, 300);
  await ana.mouse.move(320, 320);
  await button(ana, 'Configurações').click();
  await ana.getByRole('dialog').getByRole('button', { name: 'Copiar log' }).click();
  await ana.getByText('Log copiado').waitFor({ timeout: 15_000 });
  // The log is there at the click. The summary of the network takes some seconds to go in.
  assert.match(await ana.clipboard(), /^Ghostseat log \(app/);
  let text = '';
  for (let i = 0; i < 100 && !/Network: /.test(text); i++) {
    await ana.waitForTimeout(100);
    text = await ana.clipboard();
  }
  assert.equal(await ana.getByText('Copie o texto abaixo').count(), 0, 'copying opened a dialog');
  for (const part of [/Network: /, /share: live/, /send \S+: connected/, /engine: .*capturing/, /Sending 1: connected/]) assert.match(text, part);
  const code = /\/s\/(\S+)/.exec(link)[1];
  const short = await ana.locator('.code').textContent();
  assert.equal(short.length, 7);
  for (const secret of ['Ana', 'Bia', code, short, short.replace(' ', ''), short.replace(' ', '').toLowerCase(), 'localhost']) assert.ok(!text.includes(secret), `the log shows "${secret}"`);
  assert.doesNotMatch(text, /\b\d+\.\d+\.\d+\.\d+\b/, 'the log shows an address');
  writeFileSync(join(shots, 'log.txt'), text);
  // What the person copies meanwhile stays.
  await ana.getByRole('dialog').getByRole('button', { name: 'Copiar log' }).click();
  await ana.evaluate(() => globalThis.ghostseat.copy('something else'));
  await ana.waitForFunction(() => ![...document.querySelectorAll('dialog button')].some((b) => b.textContent.includes('Copiar log') && b.disabled), null, { timeout: 15_000 });
  assert.equal(await ana.clipboard(), 'something else');
  await bia.mouse.move(300, 300);
  await bia.mouse.move(320, 320);
  await button(bia, 'Configurações').click();
  await bia.getByRole('dialog').getByRole('button', { name: 'Copiar log' }).click();
  await bia.getByRole('dialog').getByLabel('Efeitos sonoros').uncheck();
  assert.equal(await bia.evaluate(() => localStorage.getItem('ghostseat.sounds')), 'false');
  step('copy the log, with nothing personal, in the app and on the page');
}, server);
