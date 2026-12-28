// The app dies in the middle of a stream: the engine cannot go on streaming by itself, and the room shows the person as
// away within seconds. Usage: node tests/crash.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { button, createRoom, joinRoom, openApp, openBrowser, playing, run, Server, share, step } from './support.mjs';

const server = await new Server(7826).start();
/** The open engines, with the number of each one. */
const engines = () => (process.platform === 'win32'
  ? [...execFileSync('tasklist', ['/fi', 'imagename eq ghostseat-engine.exe', '/fo', 'csv', '/nh']).toString().matchAll(/"ghostseat-engine\.exe","(\d+)"/g)].map((m) => m[1])
  : execFileSync('ps', ['-eo', 'pid,comm']).toString().split('\n').filter((l) => /ghostseat-engin/.test(l)) // The system cuts names at 15 letters.
    .map((l) => l.trim().split(/\s+/)[0]));

await run(async () => {
  const before = new Set(engines());
  const ana = await openApp('ana', { server: server.url });
  const link = await createRoom(ana, 'Ana');
  const bia = await openBrowser('bia');
  await joinRoom(bia, 'Bia', link);
  await share(ana);
  await playing(bia);
  const mine = engines().filter((p) => !before.has(p));
  assert.equal(mine.length, 1, 'the engine should be open');
  if (process.platform === 'win32') {
    // Only the engine dies: the stream comes back by itself, with the same choice.
    process.kill(Number(mine[0]), 'SIGKILL');
    await ana.waitForTimeout(1500);
    await button(ana, 'Parar transmissão').waitFor({ timeout: 20_000 });
    await playing(bia);
    mine[0] = engines().find((p) => !before.has(p));
    assert.ok(mine[0], 'a new engine should be open');
    step('when only the engine dies, the stream comes back by itself');
  }
  const t = Date.now();
  process.kill(ana.pid, 'SIGKILL');
  // The engine gives itself 3 s to close (engine/cmd/engine/main.go).
  while (engines().includes(mine[0]) && Date.now() - t < 5000) await bia.waitForTimeout(200);
  assert.ok(!engines().includes(mine[0]), 'the engine stayed alive without the app');
  step(`the engine closed ${((Date.now() - t) / 1000).toFixed(1)} s after the app died`);
  await bia.waitForFunction(() => document.querySelector('.tile.away'), null, { timeout: 15_000 });
  step(`the room shows who dropped within ${((Date.now() - t) / 1000).toFixed(1)} s`);
}, server);
process.exit();
