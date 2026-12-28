// The bitrate that was chosen is the one that goes out, with a picture that fills it. Usage: node tests/weight.mjs
import assert from 'node:assert/strict';
import { createRoom, joinRoom, openApp, openBrowser, playing, run, Server, share, step } from './support.mjs';

const server = await new Server(7874).start();
await run(async () => {
  const ana = await openApp('ana', { server: server.url, env: { GHOSTSEAT_TEST_IMAGE: 'snow' } });
  await ana.evaluate(() => {
    localStorage.setItem('ghostseat.performance', '{"mode":"quality","level":"high"}');
    window.seen = [];
    window.ghostseat.engine.listen((m) => m.ev === 'stats' && window.seen.push({ fps: Math.round(m.fps), kbps: m.kbps, sent: m.peers?.find((p) => p.peer !== 'me')?.sentKbps }));
  });
  const link = await createRoom(ana, 'Ana');
  const bia = await openBrowser('bia');
  await joinRoom(bia, 'Bia', link);
  await share(ana, { quality: '720p60' });
  await playing(bia);
  await bia.waitForTimeout(12_000);
  const last = await ana.evaluate(() => window.seen.slice(-5));
  console.log('  ', JSON.stringify(last));
  const mean = last.reduce((n, s) => n + s.sent / s.kbps, 0) / last.length;
  if (last.every((s) => s.fps > 55)) assert.ok(mean > 0.93 && mean < 1.08, `${Math.round(mean * 100)}% of what was chosen`);
  step(`${Math.round(mean * 100)}% of the chosen bitrate goes out`);
}, server);
process.exit();
