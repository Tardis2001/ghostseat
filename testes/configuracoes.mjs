// Configurações: os modos, os limites e a redução automática, com o vídeo sem parar.
// Uso: node testes/configuracoes.mjs
import assert from 'node:assert/strict';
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
  assert.equal(await size(bia), 1080);
  const start = Date.now();
  let worst = 0;
  let last = { t: await bia.evaluate(() => document.querySelector('.quadro.tela video').currentTime), at: Date.now() };
  const heights = [1080];
  while (Date.now() - start < 60_000 && heights.at(-1) > 720) {
    await bia.waitForTimeout(500);
    const t = await bia.evaluate(() => document.querySelector('.quadro.tela video').currentTime);
    worst = Math.max(worst, Date.now() - last.at - (t - last.t) * 1000);
    last = { t, at: Date.now() };
    const h = await size(bia);
    if (h && h !== heights.at(-1)) heights.push(h);
  }
  console.log(`  ${heights.join(' → ')} em ${Math.round((Date.now() - start) / 1000)} s, maior parada ${Math.round(worst)} ms`);
  assert.ok(heights.at(-1) <= 720, 'não reduziu');
  assert.ok(worst < 700, `o vídeo parou ${worst} ms`);
  assert.equal(await ana.evaluate(() => document.documentElement.dataset.efeitos), 'menos', 'os efeitos deveriam ceder primeiro');
  await playing(bia);
  step('com o limite apertado, a imagem diminui sem cair');
}, server);
