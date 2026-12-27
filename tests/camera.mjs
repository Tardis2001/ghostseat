// The camera, with a fake one: preview, confirmation, two people on along with the screen, and the
// microphone never requested. Usage: node tests/camera.mjs
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { button, createRoom, joinRoom, openApp, openBrowser, playing, run, Server, share, shots, step } from './support.mjs';

const server = await new Server(7814).start();
const seen = (page, name) => page.waitForFunction((n) => [...document.querySelectorAll('.tile.person.live')].some((q) => q.getAttribute('aria-label').startsWith(n) && q.querySelector('video').videoWidth > 0 && q.querySelector('video').currentTime > 0.3), name, { timeout: 20_000 });
const cameras = (page) => page.locator('.tile.person.live').count();
async function turnOn(page) {
  await page.locator('.bar').getByRole('button', { name: 'Ligar câmera' }).click();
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
      if (window.noCamera) throw new DOMException('', window.noCamera);
      return slow.call(navigator.mediaDevices, c);
    };
  });
  const fields = async () => {
    const d = bia.getByRole('dialog');
    await bia.waitForTimeout(350); // The opening animation.
    return { height: (await d.boundingBox()).height, camera: await d.getByLabel('Câmera', { exact: true }).evaluate((s) => [s.offsetWidth > 100, s.disabled, s.selectedOptions[0]?.textContent]), quality: await d.getByLabel('Qualidade').isVisible() };
  };
  await bia.locator('.bar').getByRole('button', { name: 'Ligar câmera' }).click();
  const early = await fields();
  assert.deepEqual([early.camera, early.quality], [[true, true, 'Carregando…'], true]);
  await bia.waitForTimeout(1200);
  const ready = await fields();
  assert.equal(ready.camera[1], false);
  assert.match(ready.camera[2], /fake/i);
  assert.equal(ready.height, early.height, 'the dialog changed size');
  await bia.getByRole('dialog').getByRole('button', { name: 'Cancelar' }).click();
  for (const [reason, text] of [['NotFoundError', 'Nenhuma câmera'], ['NotAllowedError', 'Câmera bloqueada']]) {
    await bia.evaluate((r) => (window.noCamera = r), reason);
    await bia.locator('.bar').getByRole('button', { name: 'Ligar câmera' }).click();
    await bia.waitForTimeout(1200);
    const none = await fields();
    assert.deepEqual([none.camera, none.quality, none.height], [[true, true, text], true, early.height]);
    await bia.getByRole('dialog').getByRole('button', { name: 'Cancelar' }).click();
  }
  await bia.evaluate(() => (window.noCamera = ''));
  step('the camera and quality fields always show, and the dialog keeps its size');

  // The line across the icon in the bar: only with the camera off, and the preview does not turn it on yet.
  const crossed = (page) => page.locator('.group .control').first().evaluate((b) => b.innerHTML.includes('m2 2 20 20'));
  assert.equal(await crossed(bia), true, 'when off, the icon has to be crossed out');
  let box = await turnOn(bia);
  assert.equal(await crossed(bia), true, 'the preview is not the camera on yet');
  await bia.waitForTimeout(500);
  assert.equal(await cameras(ana), 0, 'the preview reached the others before confirming');
  await box.getByRole('button', { name: 'Cancelar' }).click();
  await bia.waitForTimeout(500);
  assert.equal(await cameras(bia), 0);
  step('the preview is only for the person, and cancelling turns nothing on');

  box = await turnOn(bia);
  await bia.screenshot({ path: join(shots, 'camera-preview.png') });
  await box.getByRole('button', { name: 'Ligar câmera' }).click();
  await Promise.all([seen(ana, 'Bia'), seen(bia, 'Bia')]);
  assert.equal(await crossed(bia), false, 'when on, the icon cannot be crossed out');
  step('the camera of the browser shows in the app');

  box = await turnOn(ana);
  await box.getByRole('button', { name: 'Ligar câmera' }).click();
  await seen(bia, 'Ana');
  await share(ana);
  await playing(bia);
  await seen(bia, 'Ana');
  assert.equal(await cameras(bia), 2);
  await bia.waitForTimeout(500);
  await bia.screenshot({ path: join(shots, 'camera.png') });
  step('a screen and two cameras at the same time');

  await button(bia, 'Desligar câmera').click();
  await ana.waitForFunction(() => document.querySelectorAll('.tile.person.live').length === 1);
  assert.equal(await crossed(bia), true);
  step('turning the camera off removes it for everyone');

  const asked = await bia.evaluate(() => window.pedidos.map((c) => c.audio));
  assert.ok(asked.length > 0 && asked.every((a) => a === false), `microphone requested: ${asked}`);
  step('the microphone is never requested');
}, server);
