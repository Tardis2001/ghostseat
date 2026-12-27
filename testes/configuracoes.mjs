// Configurações: os modos, os limites e a redução automática, com o vídeo sem parar.
// Uso: node testes/configuracoes.mjs
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { button, createRoom, joinRoom, openApp, openBrowser, playing, run, Server, share, shots, step } from './apoio.mjs';

const server = await new Server(7815).start();
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('ghostseat.desempenho')));
const size = (page) => page.evaluate(() => document.querySelector('.quadro.tela video')?.videoHeight);

await run(async () => {
  const ana = await openApp('ana', { server: server.url, size: [1280, 860], env: { GHOSTSEAT_GASTO_DE_TESTE: '5' } });
  const ready = () => ana.waitForTimeout(350); // A animação de abrir ou de fechar.
  await button(ana, 'Configurações').click();
  const box = ana.getByRole('dialog');
  const mode = () => box.locator('input[name=modo]:checked').getAttribute('value');
  assert.equal(await mode(), 'auto');
  assert.deepEqual(await box.locator('.modos strong').allTextContents(), ['Automático', 'Leve', 'Qualidade', 'Personalizado']);
  await box.getByText('Leve', { exact: true }).click();
  assert.deepEqual(await stored(ana), { mode: 'leve' });
  await box.getByText('Avançado', { exact: true }).click();
  await ready();
  const ram = box.getByLabel('Limite de RAM', { exact: true });
  assert.equal(await ram.getAttribute('aria-valuetext'), '600 MB', 'o Avançado mostra os valores do perfil');
  // Pelo teclado: mexer em qualquer limite vira Personalizado.
  await ram.focus();
  await ana.keyboard.press('Home');
  assert.equal(await ram.getAttribute('aria-valuetext'), '450 MB', 'o mínimo seguro');
  assert.equal(await mode(), 'personalizado');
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
  assert.deepEqual([await ram.getAttribute('aria-valuetext'), await rate.getAttribute('aria-valuetext')], ['450 MB', '3 Mbps'], 'os valores da pessoa ficam guardados');
  assert.equal(await box.locator('.medidor, input[type=number]').count(), 0);
  step('perfis, mínimo seguro, uso atual, e mexer em algo vira Personalizado');

  // Tudo na mesma coluna, em qualquer largura, sem nada para fora.
  for (const [w, h] of [[1280, 900], [760, 900], [560, 800], [480, 700]]) {
    await ana.resize(w, h);
    await ready();
    const lines = await box.evaluate((d) => {
      const r = (e) => e.getBoundingClientRect();
      const rows = [...d.querySelectorAll('.linhas .ajuste')];
      const ends = (sel, side) => [...new Set(rows.flatMap((x) => [...x.querySelectorAll(sel)]).map((e) => Math.round(r(e)[side])))];
      return { rows: rows.length, names: ends('.que', 'left'), cells: ends('.controle-de', 'left'), rights: ends('.controle-de', 'right'), sliders: ends('input[type=range]', 'left').concat(ends('input[type=range]', 'right')), over: d.scrollWidth - d.clientWidth, inside: r(d).left >= 0 && r(d).right <= innerWidth };
    });
    assert.equal(lines.rows, 8);
    assert.deepEqual([lines.names.length, lines.cells.length, lines.rights.length, lines.sliders.length], [1, 1, 1, 2], `desalinhado em ${w}: ${JSON.stringify(lines)}`);
    assert.ok(lines.over <= 0 && lines.inside, `para fora em ${w}`);
    await box.locator('.modos').scrollIntoViewIfNeeded();
    await ana.screenshot({ path: join(shots, `configuracoes-${w}.png`) });
    await box.getByText('Aceleração de hardware').scrollIntoViewIfNeeded();
    await ana.screenshot({ path: join(shots, `configuracoes-${w}-baixo.png`) });
  }
  await ana.resize(1280, 860);
  step('o Avançado fica alinhado em qualquer largura');

  // Toda janela fecha com movimento, de qualquer jeito, e a resposta não espera por ele.
  await ana.evaluate(() => {
    document.addEventListener('close', (e) => {
      const seen = (window.leaving = []);
      const look = () => {
        if (!e.target.isConnected) return seen.push('fora');
        const c = getComputedStyle(e.target);
        seen.push(c.display === 'none' ? 'escondida' : Number(c.opacity));
        requestAnimationFrame(look);
      };
      look();
    }, true);
  });
  const closing = async (how, name) => {
    await how();
    await ana.waitForFunction(() => window.leaving?.at(-1) === 'fora', null, { timeout: 3000 });
    const seen = await ana.evaluate(() => { const l = window.leaving; window.leaving = null; return l; });
    const mid = seen.filter((v) => typeof v === 'number' && v > 0.02 && v < 0.98);
    assert.ok(mid.length >= 2 && mid.every((v, i) => !i || v <= mid[i - 1]), `${name}: ${JSON.stringify(seen)}`);
  };
  const again = async () => (await button(ana, 'Configurações').click(), await ready());
  await closing(() => box.getByRole('button', { name: 'Fechar' }).click(), 'pelo X');
  await again();
  await closing(() => ana.keyboard.press('Escape'), 'pelo Esc');
  await again();
  await closing(() => ana.mouse.click(5, 400), 'clicando fora');
  await ana.emulateMedia({ reducedMotion: 'reduce' });
  await again();
  await ana.keyboard.press('Escape');
  await ana.waitForTimeout(60);
  assert.equal(await ana.evaluate(() => { const d = document.querySelector('.janela'); return !d || getComputedStyle(d).display === 'none'; }), true, 'quem pediu menos movimento não espera');
  await ana.emulateMedia({ reducedMotion: 'no-preference' });
  step('toda janela fecha com movimento, menos para quem pediu sem');

  // Um limite de processador impossível de cumprir em 1080p: tem de reduzir sem derrubar ninguém.
  await ana.evaluate(() => localStorage.setItem('ghostseat.desempenho', JSON.stringify({ cpuPct: 4, bitrateMbps: 3 })));
  const link = await createRoom(ana, 'Ana');
  const bia = await openBrowser('bia');
  await joinRoom(bia, 'Bia', link);
  await ana.evaluate(() => { window.kbps = 0; window.ghostseat.engine.listen((m) => m.ev === 'stats' && (window.kbps = m.kbps)); });
  await share(ana, { quality: '1080p' });
  await playing(bia);
  await bia.waitForTimeout(1500);
  const rated = await ana.evaluate(() => window.kbps);
  assert.ok(rated > 0 && rated <= 3000, `a taxa de bits escolhida é um teto: ${rated}`);
  // Sem placa de vídeo, como nas máquinas do GitHub, a transmissão já começa em 720p.
  const first = await size(bia);
  const start = Date.now();
  let worst = 0;
  let last = { t: await bia.evaluate(() => document.querySelector('.quadro.tela video').currentTime), at: Date.now() };
  const heights = [first];
  while (Date.now() - start < 90_000 && heights.at(-1) >= first) {
    await bia.waitForTimeout(500);
    const t = await bia.evaluate(() => document.querySelector('.quadro.tela video').currentTime);
    worst = Math.max(worst, Date.now() - last.at - (t - last.t) * 1000);
    last = { t, at: Date.now() };
    const h = await size(bia);
    if (h && h !== heights.at(-1)) heights.push(h);
  }
  console.log(`  ${heights.join(' → ')} em ${Math.round((Date.now() - start) / 1000)} s, maior parada ${Math.round(worst)} ms`);
  assert.ok(heights.at(-1) < first, 'não reduziu');
  assert.ok(worst < 700, `o vídeo parou ${worst} ms`);
  assert.equal(await ana.evaluate(() => document.documentElement.dataset.efeitos), 'menos', 'os efeitos deveriam ceder primeiro');
  await playing(bia);
  step('com o limite apertado, a imagem diminui sem cair');

  await ana.mouse.move(300, 300);
  await ana.mouse.move(320, 320);
  await button(ana, 'Configurações').click();
  await ana.getByRole('dialog').getByRole('button', { name: 'Copiar log' }).click();
  await ana.getByText('Log copiado').waitFor({ timeout: 15_000 });
  const text = await ana.clipboard();
  assert.match(text, /^Log do Ghostseat \(aplicativo/);
  for (const part of [/Rede: /, /transmitir: live/, /enviar \S+: connected/, /recursos: nível/, /motor: .*capturando/, /Enviando 1: conectou/]) assert.match(text, part);
  const code = /\/s\/(\S+)/.exec(link)[1];
  const short = await ana.locator('.codigo').textContent();
  assert.equal(short.length, 7);
  for (const secret of ['Ana', 'Bia', code, short, short.replace(' ', ''), short.replace(' ', '').toLowerCase(), 'localhost']) assert.ok(!text.includes(secret), `o log mostra "${secret}"`);
  assert.doesNotMatch(text, /\b\d+\.\d+\.\d+\.\d+\b/, 'o log mostra um endereço');
  writeFileSync(join(shots, 'log.txt'), text);
  await bia.mouse.move(300, 300);
  await bia.mouse.move(320, 320);
  await button(bia, 'Configurações').click();
  await bia.getByRole('dialog').getByRole('button', { name: 'Copiar log' }).click();
  await bia.getByRole('dialog').getByLabel('Efeitos sonoros').uncheck();
  assert.equal(await bia.evaluate(() => localStorage.getItem('ghostseat.sons')), 'false');
  step('copiar o log, sem nada pessoal, no aplicativo e na página');
}, server);
