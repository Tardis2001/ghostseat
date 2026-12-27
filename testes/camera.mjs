// A câmera, com uma câmera falsa: prévia, confirmação, duas pessoas ligadas junto com a tela, e o
// microfone nunca pedido. Uso: node testes/camera.mjs
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { button, createRoom, joinRoom, openApp, openBrowser, playing, run, Server, share, shots, step } from './apoio.mjs';

const server = await new Server(7814).start();
const seen = (page, name) => page.waitForFunction((n) => [...document.querySelectorAll('.quadro.pessoa.vivo')].some((q) => q.getAttribute('aria-label').startsWith(n) && q.querySelector('video').videoWidth > 0 && q.querySelector('video').currentTime > 0.3), name, { timeout: 20_000 });
const cameras = (page) => page.locator('.quadro.pessoa.vivo').count();
async function turnOn(page) {
  await button(page, 'Ligar câmera').click();
  const box = page.getByRole('dialog');
  await box.locator('video').evaluate((v) => new Promise((r) => (v.videoWidth ? r() : v.addEventListener('playing', r))));
  return box;
}

await run(async () => {
  const ana = await openApp('ana', { server: server.url, size: [1280, 800], args: ['--use-fake-device-for-media-stream'] });
  const link = await createRoom(ana, 'Ana');
  const bia = await openBrowser('bia');
  await bia.addInitScript(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.pedidos = [];
    navigator.mediaDevices.getUserMedia = (c) => (window.pedidos.push(c), real(c));
  });
  await joinRoom(bia, 'Bia', link);

  let box = await turnOn(bia);
  await bia.waitForTimeout(500);
  assert.equal(await cameras(ana), 0, 'a prévia apareceu para os outros antes da confirmação');
  await box.getByRole('button', { name: 'Cancelar' }).click();
  await bia.waitForTimeout(500);
  assert.equal(await cameras(bia), 0);
  step('a prévia é só da pessoa, e cancelar não liga nada');

  box = await turnOn(bia);
  await bia.screenshot({ path: join(shots, 'camera-previa.png') });
  await box.getByRole('button', { name: 'Ligar câmera' }).click();
  await Promise.all([seen(ana, 'Bia'), seen(bia, 'Bia')]);
  step('a câmera do navegador aparece no aplicativo');

  box = await turnOn(ana);
  await box.getByRole('button', { name: 'Ligar câmera' }).click();
  await seen(bia, 'Ana');
  await share(ana);
  await playing(bia);
  await seen(bia, 'Ana');
  assert.equal(await cameras(bia), 2);
  await bia.waitForTimeout(500);
  await bia.screenshot({ path: join(shots, 'camera.png') });
  step('tela e duas câmeras ao mesmo tempo');

  await button(bia, 'Desligar câmera').click();
  await ana.waitForFunction(() => document.querySelectorAll('.quadro.pessoa.vivo').length === 1);
  step('desligar a câmera some para todos');

  const asked = await bia.evaluate(() => window.pedidos.map((c) => c.audio));
  assert.ok(asked.length > 0 && asked.every((a) => a === false), `microfone pedido: ${asked}`);
  step('o microfone nunca é pedido');
}, server);
