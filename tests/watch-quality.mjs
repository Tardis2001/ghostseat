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

  const pace = (page) => page.evaluate(async () => {
    const q = () => document.querySelector('.tile.stream video').getVideoPlaybackQuality().totalVideoFrames;
    const [n, at] = [q(), performance.now()];
    await new Promise((r) => setTimeout(r, 3000));
    return Math.round((q() - n) / ((performance.now() - at) / 1000));
  });
  for (const [value, lines, fps] of [['480p60', 480, 60], ['480p30', 480, 30], ['360p60', 360, 60], ['720p30', 720, 30], ['480p30', 480, 30]]) {
    await pick(bia, value);
    await gets(bia, lines);
    await bia.waitForTimeout(1500);
    const got = await pace(bia);
    if (fps === 30) assert.ok(got <= 33, `${value} came at ${got} FPS`);
  }
  step('and the frames per second they picked');

  // The gear of the stream: only for this one, and the settings stay as the standard.
  const gear = (page) => page.locator('.tile.stream').getByRole('button', { name: 'Qualidade', exact: true });
  const menu = (page) => page.getByRole('menu', { name: 'Qualidade ao assistir' });
  const options = (page) => menu(page).getByRole('menuitemradio').allInnerTexts().then((all) => all.map((t) => t.replace(/\s+/g, ' ').trim()));
  await davi.mouse.move(500, 320);
  await gear(davi).click();
  assert.deepEqual(await options(davi), ['1080p 60 FPS original', '1080p 30 FPS', '720p 60 FPS', '720p 30 FPS', '480p 60 FPS', '480p 30 FPS', '360p 60 FPS', '360p 30 FPS']);
  assert.match(await menu(davi).locator('[aria-checked=true]').innerText(), /1080p 60 FPS/);
  if (process.env.TEST_SHOT) await davi.screenshot({ path: process.env.TEST_SHOT });
  const focused = () => davi.evaluate(() => document.querySelector('.tile.stream').classList.contains('focus'));
  const before = await focused();
  await davi.mouse.click(300, 500);
  await menu(davi).waitFor({ state: 'hidden' });
  await davi.waitForTimeout(500);
  assert.equal(await focused(), before, 'closing the list also clicked the tile');
  await davi.mouse.move(500, 320);
  await gear(davi).click();
  await menu(davi).getByText('480p 30 FPS').click();
  await gets(davi, 480);
  await davi.mouse.move(520, 330);
  await gear(davi).click();
  assert.equal(await menu(davi).locator('[aria-checked=true]').innerText(), '480p 30 FPS');
  await davi.keyboard.press('Escape');
  await pick(davi, '720p30');
  await davi.waitForTimeout(1500);
  assert.equal(await height(davi), 480, 'the settings are only the standard: the choice for this stream stays');
  await davi.mouse.move(500, 320);
  await gear(davi).click();
  await menu(davi).getByText('1080p 60 FPS').click();
  await gets(davi, 1080);
  step('the gear picks the quality of one stream, over the standard of the settings');

  if ((await ana.evaluate(() => document.body.innerText)).includes('GPU indisponível')) return;
  // A third extra version is too much: the viewer is told, and gets the closest one.
  await davi.mouse.move(500, 320);
  await gear(davi).click();
  await menu(davi).getByText('1080p 30 FPS').click();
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
