// The camera, with a fake one: preview, confirmation, two people on along with the screen, and the
// microfone nunca pedido. Uso: node testes/camera.mjs
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { button, createRoom, joinRoom, openApp, openBrowser, playing, run, Server, share, shots, step } from './apoio.mjs';

const server = await new Server(7814).start();
const seen = (page, name) => page.waitForFunction((n) => [...document.querySelectorAll('.quadro.pessoa.vivo')].some((q) => q.getAttribute('aria-label').startsWith(n) && q.querySelector('video').videoWidth > 0 && q.querySelector('video').currentTime > 0.3), name, { timeout: 20_000 });
const cameras = (page) => page.locator('.quadro.pessoa.vivo').count();
async function turnOn(page) {
  await page.locator('.barra').getByRole('button', { name: 'Ligar câmera' }).click();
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

  // Both fields are there from the start, with the camera still opening, and the dialog does not change size.
  await bia.evaluate(() => {
    const slow = navigator.mediaDevices.getUserMedia;
    navigator.mediaDevices.getUserMedia = async (c) => {
      await new Promise((r) => setTimeout(r, 900));
      if (window.semCamera) throw new DOMException('', window.semCamera);
      return slow.call(navigator.mediaDevices, c);
    };
  });
  const fields = async () => {
    const d = bia.getByRole('dialog');
    await bia.waitForTimeout(350); // The opening animation.
    return { height: (await d.boundingBox()).height, camera: await d.getByLabel('Câmera', { exact: true }).evaluate((s) => [s.offsetWidth > 100, s.disabled, s.selectedOptions[0]?.textContent]), quality: await d.getByLabel('Qualidade').isVisible() };
  };
  await bia.locator('.barra').getByRole('button', { name: 'Ligar câmera' }).click();
  const early = await fields();
  assert.deepEqual([early.camera, early.quality], [[true, true, 'Carregando…'], true]);
  await bia.waitForTimeout(1200);
  const ready = await fields();
  assert.equal(ready.camera[1], false);
  assert.match(ready.camera[2], /fake/i);
  assert.equal(ready.height, early.height, 'a janela mudou de tamanho');
  await bia.getByRole('dialog').getByRole('button', { name: 'Cancelar' }).click();
  for (const [reason, text] of [['NotFoundError', 'Nenhuma câmera'], ['NotAllowedError', 'Câmera bloqueada']]) {
    await bia.evaluate((r) => (window.semCamera = r), reason);
    await bia.locator('.barra').getByRole('button', { name: 'Ligar câmera' }).click();
    await bia.waitForTimeout(1200);
    const none = await fields();
    assert.deepEqual([none.camera, none.quality, none.height], [[true, true, text], true, early.height]);
    await bia.getByRole('dialog').getByRole('button', { name: 'Cancelar' }).click();
  }
  await bia.evaluate(() => (window.semCamera = ''));
  step('os campos de câmera e qualidade aparecem sempre, sem a janela mudar de tamanho');

  // The line across the icon in the bar: only with the camera off, and the preview does not turn it on yet.
  const crossed = (page) => page.locator('.grupo .controle').first().evaluate((b) => b.innerHTML.includes('m2 2 20 20'));
  assert.equal(await crossed(bia), true, 'desligada, o desenho tem de estar riscado');
  let box = await turnOn(bia);
  assert.equal(await crossed(bia), true, 'a prévia ainda não é a câmera ligada');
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
  assert.equal(await crossed(bia), false, 'ligada, o desenho não pode estar riscado');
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
  assert.equal(await crossed(bia), true);
  step('desligar a câmera some para todos');

  const asked = await bia.evaluate(() => window.pedidos.map((c) => c.audio));
  assert.ok(asked.length > 0 && asked.every((a) => a === false), `microfone pedido: ${asked}`);
  step('o microfone nunca é pedido');
}, server);
