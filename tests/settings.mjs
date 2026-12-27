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
  const mode = () => box.locator('input[name=profile]:checked').getAttribute('value');
  assert.equal(await mode(), 'auto');
  assert.deepEqual(await box.locator('.profiles strong').allTextContents(), ['Automático', 'Leve', 'Qualidade', 'Personalizado']);
  await box.getByText('Leve', { exact: true }).click();
  assert.deepEqual(await stored(ana), { mode: 'light' });
  await box.getByText('Avançado', { exact: true }).click();
  await ready();
  const ram = box.getByLabel('Limite de RAM', { exact: true });
  assert.equal(await ram.getAttribute('aria-valuetext'), '600 MB', 'Advanced shows the values of the profile');
  // By keyboard: touching any limit becomes Custom.
  await ram.focus();
  await ana.keyboard.press('Home');
  assert.equal(await ram.getAttribute('aria-valuetext'), '450 MB', 'the safe minimum');
  assert.equal(await mode(), 'custom');
  await box.getByText(/^Em uso: [\d.,]+ MB$/).waitFor({ timeout: 8000 });
  const rate = box.getByLabel('Taxa de bits', { exact: true });
  assert.equal(await rate.getAttribute('aria-valuetext'), 'Automática');
  await rate.focus();
  for (let i = 0; i < 5; i++) await ana.keyboard.press('ArrowRight');
  assert.equal(await rate.getAttribute('aria-valuetext'), '3 Mbps');
  await box.getByText('Automático', { exact: true }).click();
  assert.equal(await ram.getAttribute('aria-valuetext'), '1.000 MB');
  assert.equal(await rate.getAttribute('aria-valuetext'), 'Automática');
  await box.getByText('Personalizado', { exact: true }).click();
  assert.deepEqual([await ram.getAttribute('aria-valuetext'), await rate.getAttribute('aria-valuetext')], ['450 MB', '3 Mbps'], "the person's values are kept");
  assert.equal(await box.locator('.medidor, input[type=number]').count(), 0);
  step('profiles, safe minimum, current use, and touching anything becomes Custom');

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
    await box.locator('.profiles').scrollIntoViewIfNeeded();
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

  // A CPU limit impossible to meet at 1080p: it has to reduce without dropping anyone.
  await ana.evaluate(() => localStorage.setItem('ghostseat.performance', JSON.stringify({ cpuPct: 4, bitrateMbps: 3 })));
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
  const start = Date.now();
  let worst = 0;
  let last = { t: await bia.evaluate(() => document.querySelector('.tile.stream video').currentTime), at: Date.now() };
  const heights = [first];
  while (Date.now() - start < 90_000 && heights.at(-1) >= first) {
    await bia.waitForTimeout(500);
    const t = await bia.evaluate(() => document.querySelector('.tile.stream video').currentTime);
    worst = Math.max(worst, Date.now() - last.at - (t - last.t) * 1000);
    last = { t, at: Date.now() };
    const h = await size(bia);
    if (h && h !== heights.at(-1)) heights.push(h);
  }
  console.log(`  ${heights.join(' → ')} in ${Math.round((Date.now() - start) / 1000)} s, longest stop ${Math.round(worst)} ms`);
  assert.ok(heights.at(-1) < first, 'did not reduce');
  assert.ok(worst < 700, `the video stopped for ${worst} ms`);
  assert.equal(await ana.evaluate(() => document.documentElement.dataset.effects), 'less', 'the effects should give way first');
  await playing(bia);
  step('with a tight limit, the picture gets smaller without dropping');

  await ana.mouse.move(300, 300);
  await ana.mouse.move(320, 320);
  await button(ana, 'Configurações').click();
  await ana.getByRole('dialog').getByRole('button', { name: 'Copiar log' }).click();
  await ana.getByText('Log copiado').waitFor({ timeout: 15_000 });
  const text = await ana.clipboard();
  assert.match(text, /^Ghostseat log \(app/);
  for (const part of [/Network: /, /share: live/, /send \S+: connected/, /resources: level/, /engine: .*capturing/, /Sending 1: connected/]) assert.match(text, part);
  const code = /\/s\/(\S+)/.exec(link)[1];
  const short = await ana.locator('.code').textContent();
  assert.equal(short.length, 7);
  for (const secret of ['Ana', 'Bia', code, short, short.replace(' ', ''), short.replace(' ', '').toLowerCase(), 'localhost']) assert.ok(!text.includes(secret), `the log shows "${secret}"`);
  assert.doesNotMatch(text, /\b\d+\.\d+\.\d+\.\d+\b/, 'the log shows an address');
  writeFileSync(join(shots, 'log.txt'), text);
  await bia.mouse.move(300, 300);
  await bia.mouse.move(320, 320);
  await button(bia, 'Configurações').click();
  await bia.getByRole('dialog').getByRole('button', { name: 'Copiar log' }).click();
  await bia.getByRole('dialog').getByLabel('Efeitos sonoros').uncheck();
  assert.equal(await bia.evaluate(() => localStorage.getItem('ghostseat.sounds')), 'false');
  step('copy the log, with nothing personal, in the app and on the page');
}, server);
