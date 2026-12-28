// Each viewer picks the quality they get. The streamer only makes what someone wants, up to a limit.
// Usage: node tests/watch-quality.mjs
import assert from 'node:assert/strict';
import { button, createRoom, joinRoom, openApp, openBrowser, playing, run, Server, share, step } from './support.mjs';

const server = await new Server(7887).start();
const height = (page) => page.evaluate(() => document.querySelector('.tile.stream video').videoHeight);
const gets = (page, h, ms = 15_000) => page.waitForFunction((want) => document.querySelector('.tile.stream video').videoHeight === want, h, { timeout: ms }).catch(async () => assert.equal(await height(page), h));
async function pick(page, value) {
  await page.mouse.move(400, 300 + Math.random() * 40);
  await button(page, 'Configurações').click();
  await page.getByRole('dialog').getByLabel('Resolução ao assistir').selectOption(value);
  await page.getByRole('dialog').getByRole('button', { name: 'Fechar' }).click();
}

await run(async () => {
  const ana = await openApp('ana', { server: server.url, size: [1280, 800] });
  const link = await createRoom(ana, 'Ana');
  const viewers = [];
  for (const name of ['Bia', 'Caio', 'Davi']) {
    const page = await openBrowser(name);
    await joinRoom(page, name, link);
    viewers.push(page);
  }
  const [bia, caio, davi] = viewers;
  await share(ana, { quality: '1080p60' });
  for (const v of viewers) await playing(v);
  await gets(bia, 1080);
  await bia.evaluate(() => { const v = document.querySelector('.tile.stream video'); window.last = v.currentTime; window.stops = 0; setInterval(() => { if (v.currentTime === window.last) window.stops++; window.last = v.currentTime; }, 250); });
  await pick(bia, '720p30');
  await gets(bia, 720);
  await pick(caio, '360p30');
  await gets(caio, 360);
  assert.equal(await height(davi), 1080, 'the choice of one is not the choice of all');
  step('each viewer gets the quality they picked');

  if ((await ana.evaluate(() => document.body.innerText)).includes('GPU indisponível')) return;
  // A third extra version is too much: the viewer is told, and gets the closest one.
  await pick(davi, '1080p30');
  await davi.getByText(/Ana não consegue enviar 1080p 30 FPS agora/).waitFor({ timeout: 8000 });
  assert.equal(await height(davi), 1080);
  await pick(caio, 'normal');
  await gets(caio, 1080);
  await pick(bia, '1080p60');
  await gets(bia, 1080);
  assert.ok(await bia.evaluate(() => window.stops) <= 2, 'the picture stopped while changing');
  step('up to a limit, and changing does not stop the picture');
}, server);
process.exit();
