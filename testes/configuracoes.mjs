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
  await button(ana, 'Configurações').click();
  const box = ana.getByRole('dialog');
  assert.equal(await box.locator('input[name=modo]:checked').getAttribute('value'), 'auto');
  await box.getByText('Leve', { exact: true }).click();
  assert.equal((await stored(ana)).maxSend, '720p30');
  await box.getByText('Avançado').click();
  const memory = box.getByLabel('Memória, em MB');
  await memory.fill('100');
  await memory.press('Tab');
  assert.equal((await stored(ana)).memMB, 450, 'aceitou menos que o mínimo seguro');
  assert.equal(await box.locator('input[name=modo]:checked').count(), 0, 'com um limite mexido, nenhum modo pronto fica marcado');
  await box.getByText(/usando [\d,]+ de 450 MB/).waitFor({ timeout: 8000 });
  await ana.screenshot({ path: join(shots, 'configuracoes.png') });
  await button(ana, 'Restaurar padrão').click();
  assert.equal((await stored(ana)).memMB, 1000);
  await box.getByRole('button', { name: 'Fechar' }).click();
  step('modos, mínimo seguro, uso atual e restaurar padrão');

  // Um limite de processador impossível de cumprir em 1080p: tem de reduzir sem derrubar ninguém.
  await ana.evaluate(() => localStorage.setItem('ghostseat.desempenho', JSON.stringify({ cpuPct: 4 })));
  const link = await createRoom(ana, 'Ana');
  const bia = await openBrowser('bia');
  await joinRoom(bia, 'Bia', link);
  await share(ana, { quality: '1080p' });
  await playing(bia);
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
  await bia.getByRole('dialog').getByLabel('Sons da sala').uncheck();
  assert.equal(await bia.evaluate(() => localStorage.getItem('ghostseat.sons')), 'false');
  step('copiar o log, sem nada pessoal, no aplicativo e na página');
}, server);
