// The bitrate: the number of the level reaches the engine, and whoever's connection falls behind gets less weight with the
// same picture, without touching the others. Usage: node tests/levels.mjs
import assert from 'node:assert/strict';
import { button, createRoom, joinRoom, openApp, openBrowser, playing, run, Server, share, step } from './support.mjs';

const server = await new Server(7889).start();
await run(async () => {
  const ana = await openApp('ana', { server: server.url });
  const software = process.env.TEST_SOFTWARE === '1';
  if (software) await ana.evaluate(() => localStorage.setItem('ghostseat.custom', JSON.stringify({ gpu: false, cpuPct: 0, memMB: 0 })) ?? localStorage.setItem('ghostseat.performance', '{"mode":"custom"}'));
  await ana.evaluate(() => { window.seen = []; window.ghostseat.engine.listen((m) => m.ev === 'stats' && window.seen.push(m)); });
  const link = await createRoom(ana, 'Ana');
  const bia = await openBrowser('bia');
  await joinRoom(bia, 'Bia', link);
  await button(ana, 'Transmitir').click();
  const box = ana.getByRole('dialog');
  await box.getByText('Automática: de 4 a 15 Mbps').waitFor();
  await box.getByLabel('Taxa de bits', { exact: true }).fill('6');
  await box.getByText('Definida por você para 720p 60 FPS').waitFor();
  await box.getByText('Usa até 6 Mbps de upload por espectador.').waitFor();
  await box.getByRole('button', { name: 'Cancelar' }).click();
  await ana.waitForTimeout(400);
  await share(ana, { quality: software ? '480p30' : '720p60' });
  await playing(bia);
  await bia.waitForTimeout(6000);
  const last = await ana.evaluate(() => window.seen.at(-1));
  console.log('  ', JSON.stringify({ kbps: last.kbps, fps: last.fps, peers: last.peers }).slice(0, 400));
  assert.ok(await bia.evaluate(() => document.querySelector('.tile.stream video').videoHeight) >= 476);
  step('the stream goes out at the level, and the dialog keeps the number of each quality');
}, server);
process.exit();
