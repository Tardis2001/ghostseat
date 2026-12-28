// The bitrate: the number of the level reaches the engine, and whoever's connection falls behind is told, without any
// change by itself. Usage: node tests/levels.mjs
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
  await box.getByText('De 6 a 20 Mbps, conforme a conexão.').waitFor();
  assert.deepEqual([await exact.isDisabled(), await general.isDisabled()], [true, false]);
  await general.fill('3');
  await box.getByText('20 Mbps para 720p 60 FPS.').waitFor();
  // A number of the person's own starts at the one of the level, and is only for this quality.
  await ana.waitForTimeout(400); // The opening animation.
  const height = (await box.boundingBox()).height;
  await custom.check();
  assert.deepEqual([await exact.isDisabled(), await general.isDisabled(), await shows(exact), await shows(general)], [false, false, '20 Mbps', 'Personalizado']);
  await exact.fill('6');
  await box.getByText('Usa até 6 Mbps de upload por espectador.').waitFor();
  assert.equal((await box.boundingBox()).height, height, 'the dialog changed size');
  if (process.env.TEST_SHOT) await ana.screenshot({ path: process.env.TEST_SHOT });
  await box.locator('input[name=height][value="1080"]').check({ force: true });
  assert.deepEqual([await custom.isChecked(), await shows(general)], [false, 'Alto'], 'another quality keeps the level');
  await box.locator('input[name=height][value="720"]').check({ force: true });
  assert.equal(await shows(exact), '6 Mbps');
  // With the mouse: to the end and back, in one go. It must not get stuck.
  await custom.uncheck();
  const track = await general.boundingBox();
  const at = (part) => [track.x + 8 + (track.width - 16) * part, track.y + track.height / 2];
  await ana.mouse.move(...at(0.75));
  await ana.mouse.down();
  await ana.mouse.move(...at(1), { steps: 6 });
  assert.deepEqual([await shows(general), await custom.isChecked(), await shows(exact)], ['Personalizado', true, '20 Mbps']);
  await ana.mouse.move(...at(0.5), { steps: 6 });
  assert.deepEqual([await shows(general), await custom.isChecked()], ['Médio', false]);
  await ana.mouse.move(...at(1), { steps: 6 });
  await ana.mouse.up();
  assert.deepEqual([await shows(general), await shows(exact)], ['Personalizado', '20 Mbps'], 'the mouse went by the high one on the way');
  await general.fill('3');
  assert.equal(await shows(general), 'Alto', 'back to the level');
  await box.getByText('Usa até 20 Mbps de upload por espectador.').waitFor();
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
  if (software) return;

  const carla = await openApp('carla', { server: server.url, env: { GHOSTSEAT_TEST_NET: 'kbps=6000 queue=64 delay=10', GHOSTSEAT_TEST_IMAGE: 'snow' } });
  const other = await createRoom(carla, 'Carla');
  const davi = await openBrowser('davi');
  await joinRoom(davi, 'Davi', other);
  await share(carla, { quality: '720p60' });
  await playing(davi);
  await davi.getByText('Sua internet não acompanha a transmissão de Carla. Escolha uma qualidade menor na engrenagem do vídeo.').waitFor({ timeout: 40_000 });
  assert.equal(await davi.evaluate(() => document.querySelector('.tile.stream video').videoHeight), 720, 'it changed by itself');
  await davi.mouse.move(500, 320);
  await davi.locator('.tile.stream').getByRole('button', { name: 'Qualidade', exact: true }).click();
  await davi.getByRole('menuitemradio', { name: '360p 30 FPS' }).click();
  await davi.waitForFunction(() => document.querySelector('.tile.stream video').videoHeight === 360, null, { timeout: 20_000 });
  step('a slow connection is only told, and the gear solves it');
}, server);
process.exit();
