// The app dies in the middle of a stream: the engine cannot go on streaming by itself, and the room shows the person as
// away within seconds. Usage: node testes/queda.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRoom, joinRoom, openApp, openBrowser, playing, run, Server, share, step } from './apoio.mjs';

const server = await new Server(7826).start();
/** The open engines, with the number of each one. */
const engines = () => (process.platform === 'win32'
  ? [...execFileSync('tasklist', ['/fi', 'imagename eq ghostseat-motor.exe', '/fo', 'csv', '/nh']).toString().matchAll(/"ghostseat-motor\.exe","(\d+)"/g)].map((m) => m[1])
  : execFileSync('ps', ['-eo', 'pid,comm']).toString().split('\n').filter((l) => /ghostseat-motor/.test(l)).map((l) => l.trim().split(/\s+/)[0]));

await run(async () => {
  const before = new Set(engines());
  const ana = await openApp('ana', { server: server.url });
  const link = await createRoom(ana, 'Ana');
  const bia = await openBrowser('bia');
  await joinRoom(bia, 'Bia', link);
  await share(ana);
  await playing(bia);
  const mine = engines().filter((p) => !before.has(p));
  assert.equal(mine.length, 1, 'o motor deveria estar aberto');
  const t = Date.now();
  process.kill(ana.pid, 'SIGKILL');
  // The engine gives itself 3 s to close (motor/cmd/motor/main.go).
  while (engines().includes(mine[0]) && Date.now() - t < 5000) await bia.waitForTimeout(200);
  assert.ok(!engines().includes(mine[0]), 'the engine stayed alive without the app');
  step(`the engine closed ${((Date.now() - t) / 1000).toFixed(1)} s after the app died`);
  await bia.waitForFunction(() => document.querySelector('.quadro.ausente'), null, { timeout: 15_000 });
  step(`o motor fecha junto, e a sala mostra quem caiu em ${((Date.now() - t) / 1000).toFixed(1)} s`);
}, server);
process.exit();
