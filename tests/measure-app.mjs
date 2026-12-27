// Measures the app in each situation, without a window or sound, with the test picture encoded for real.
// TEST_APP=path measures the packaged one. Usage: node tests/measure-app.mjs
import { measure } from '../scripts/measure.mjs';
import { answer, button, createRoom, openApp, playing, run, Server, share } from './support.mjs';

const server = await new Server(7812).start();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const wake = async (p) => {
  await p.mouse.move(300, 300);
  await p.mouse.move(320, 320);
};
const start = async (p, quality) => (await wake(p), share(p, { quality }));
const stop = async (p) => {
  await wake(p);
  await button(p, 'Parar transmissão').click();
  await answer(p, 'Parar');
  await button(p, 'Transmitir').waitFor();
};

await run(async () => {
  const rows = {};
  const [a, b, c] = [await openApp('a', { server: server.url, size: [1280, 760] }), await openApp('b', { server: server.url, size: [1280, 760] }), await openApp('c', { server: server.url, size: [1280, 760] })];
  const record = async (name) => (rows[name] = await measure(a.pid, 8));
  const link = await createRoom(a, 'A');
  await wait(4000);
  await record('Idle in the room');
  for (const [p, n] of [[b, 'B'], [c, 'C']]) {
    await p.getByLabel('Seu nome').fill(n);
    await button(p, 'Entrar em uma sala').click();
    await p.keyboard.type(link);
    await p.keyboard.press('Enter');
    await p.getByText(`${n} (você)`).waitFor();
  }
  await start(b, '720p');
  await playing(a, 1);
  await record('Watching 1 at 720p60');
  await start(c, '720p');
  await playing(a, 2);
  await record('Watching 2');
  await start(a, '720p');
  await playing(b, 2);
  await wait(3000);
  await record('Watching 2 and streaming 720p60 to 2, with preview');
  await stop(b);
  await stop(c);
  await wait(3000);
  await record('Only streaming 720p60 to 2, with preview');
  await wake(a);
  await button(a, 'Ocultar prévia').click();
  await wait(3000);
  await record('Only streaming 720p60 to 2, no preview');
  await stop(a);
  await start(a, '1080p');
  await playing(b, 1);
  await wait(4000);
  await record('Only streaming 1080p60 to 2, no preview');
  await stop(a);
  await wait(6000);
  await record('Idle in the room, after all that');
  console.table(rows);
}, server);
