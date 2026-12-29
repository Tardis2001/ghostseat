// The app dies in the middle of a stream: the engine cannot go on streaming by itself, and the room shows the person as
// away within seconds. Usage: node tests/crash.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { button, createRoom, joinRoom, openApp, openBrowser, playing, run, Server, share, shots, step, wholeButtons } from './support.mjs';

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

  // The next time it opens, it says so, and hands over the log of the session that died.
  const file = join(shots, 'exported-log.txt');
  rmSync(file, { force: true });
  const again = await openApp('ana', { server: server.url, env: { GHOSTSEAT_TEST_SAVE: file } });
  const notice = again.getByText('O Ghostseat não foi fechado corretamente da última vez.');
  await notice.waitFor({ timeout: 15_000 });
  await again.screenshot({ path: join(shots, 'crash-notice.png') });
  assert.deepEqual(await wholeButtons(again), []);
  await button(again, 'Copiar log').click();
  await again.getByText('Log copiado').waitFor();
  const died = await again.clipboard();
  assert.match(died, /^=== Opened .*\n[\s\S]*share: live/);
  assert.doesNotMatch(died, /=== Closed/);
  for (const secret of ['Ana', 'Bia', /\/s\/(\S+)/.exec(link)[1]]) assert.ok(!died.includes(secret), `the log shows "${secret}"`);
  await again.locator('.trouble').getByRole('button', { name: 'Fechar' }).click();
  await notice.waitFor({ state: 'detached' });
  await button(again, 'Configurações').click();
  await again.getByRole('dialog').getByRole('button', { name: 'Exportar log' }).click();
  await again.getByText('Log exportado').waitFor();
  await again.screenshot({ path: join(shots, 'export-log.png') });
  assert.equal(readFileSync(file, 'utf8').match(/^=== Opened /gm).length, 2, 'the file has every session');
  step('opening again after a crash offers the log, and exporting takes every session');

  await again.quit();
  const well = await openApp('ana', { server: server.url });
  await well.getByLabel('Seu nome').waitFor();
  await well.waitForTimeout(1000);
  assert.equal(await well.locator('.trouble').count(), 0, 'it closed well and still complains');
  step('closing as it should says nothing');
}, server);
process.exit();
