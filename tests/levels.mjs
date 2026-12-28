// The bitrate: the number of the level reaches the engine, and whoever's connection falls behind gets less weight with the
// same picture, without touching the others. Usage: node tests/levels.mjs
import assert from 'node:assert/strict';
import { button, createRoom, joinRoom, openApp, openBrowser, playing, run, Server, share, step } from './support.mjs';

const server = await new Server(7889).start();
await run(async () => {
  const ana = await openApp('ana', { server: server.url, size: [1000, 820] });
  const software = process.env.TEST_SOFTWARE === '1';
  if (software) await ana.evaluate(() => localStorage.setItem('ghostseat.custom', JSON.stringify({ gpu: false, cpuPct: 0, memMB: 0 })) ?? localStorage.setItem('ghostseat.performance', '{"mode":"custom"}'));
  await ana.evaluate(() => { window.seen = []; window.ghostseat.engine.listen((m) => m.ev === 'stats' && window.seen.push(m)); });
  const link = await createRoom(ana, 'Ana');
  const bia = await openBrowser('bia');
  await joinRoom(bia, 'Bia', link);
  await button(ana, 'Transmitir').click();
  const box = ana.getByRole('dialog');
  // The general level is there, already at the one of the settings. In the automatic one, only the range shows.
  const general = box.getByLabel('Taxa de bits', { exact: true });
  const exact = box.getByLabel('Taxa personalizada', { exact: true });
  const custom = box.getByLabel('Personalizar taxa de bits');
  const shows = (el) => el.getAttribute('aria-valuetext');
  assert.equal(await shows(general), 'Automático');
  await box.getByText('De 4 a 15 Mbps, conforme a conexão.').waitFor();
  assert.deepEqual([await exact.isDisabled(), await general.isDisabled()], [true, false]);
  await general.fill('3');
  await box.getByText('15 Mbps para 720p 60 FPS.').waitFor();
  // A number of the person's own starts at the one of the level, locks it, and is only for this quality.
  await ana.waitForTimeout(400); // The opening animation.
  const height = (await box.boundingBox()).height;
  await custom.check();
  assert.deepEqual([await exact.isDisabled(), await general.isDisabled(), await shows(exact), await shows(general)], [false, true, '15 Mbps', 'Personalizado']);
  await exact.fill('6');
  await box.getByText('Usa até 6 Mbps de upload por espectador.').waitFor();
  assert.equal((await box.boundingBox()).height, height, 'the dialog changed size');
  if (process.env.TEST_SHOT) await ana.screenshot({ path: process.env.TEST_SHOT });
  await box.locator('input[name=height][value="1080"]').check({ force: true });
  assert.deepEqual([await custom.isChecked(), await general.isDisabled()], [false, false], 'another quality keeps the level');
  await box.locator('input[name=height][value="720"]').check({ force: true });
  assert.equal(await shows(exact), '6 Mbps');
  await custom.uncheck();
  assert.equal(await shows(general), 'Alto', 'back to the level');
  await box.getByText('Usa até 15 Mbps de upload por espectador.').waitFor();
  step('the level, and a number only for one quality, in the share dialog');
  await box.getByRole('button', { name: 'Cancelar' }).click();
  await ana.waitForTimeout(400);
  await share(ana, { quality: software ? '480p30' : '720p60' });
  await playing(bia);
  await bia.waitForTimeout(6000);
  const last = await ana.evaluate(() => window.seen.at(-1));
  console.log('  ', JSON.stringify({ kbps: last.kbps, fps: last.fps, peers: last.peers }).slice(0, 400));
  assert.ok(await bia.evaluate(() => document.querySelector('.tile.stream video').videoHeight) >= 476);
  step('the stream goes out');
}, server);
process.exit();
