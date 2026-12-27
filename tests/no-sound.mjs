// When the sound cannot start, the video goes on and the person is told. Only on Linux, where the sound tools can be
// hidden from the engine. Usage: node tests/no-sound.mjs
import assert from 'node:assert/strict';
import { button, createRoom, joinRoom, openApp, openBrowser, playing, run, Server, share, step } from './support.mjs';

const server = await new Server(7818).start();
await run(async () => {
  const ana = await openApp('ana', { server: server.url, env: { PATH: '/nao-existe' } });
  const errors = [];
  ana.on('pageerror', (e) => errors.push(e.message));
  const link = await createRoom(ana, 'Ana');
  const bia = await openBrowser('bia');
  await joinRoom(bia, 'Bia', link);
  await share(ana);
  await playing(bia);
  await button(ana, 'Detalhes da transmissão').click();
  await ana.getByText('Som desativado: não foi possível separar o som do Discord.').waitFor({ timeout: 5000 });
  assert.deepEqual(errors, []);
  step('without sound the video goes on and the notice shows');
}, server);
