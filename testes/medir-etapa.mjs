// Measures the app in each situation, without a window or sound, with the test picture encoded for real.
// APLICATIVO=path measures the packaged one. Usage: node testes/medir-etapa.mjs
import { measure } from '../scripts/medir.mjs';
import { answer, button, createRoom, openApp, playing, run, Server, share } from './apoio.mjs';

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
  await record('Parado na sala');
  for (const [p, n] of [[b, 'B'], [c, 'C']]) {
    await p.getByLabel('Seu nome').fill(n);
    await button(p, 'Entrar em uma sala').click();
    await p.keyboard.type(link);
    await p.keyboard.press('Enter');
    await p.getByText(`${n} (você)`).waitFor();
  }
  await start(b, '720p');
  await playing(a, 1);
  await record('Assistindo 1 em 720p60');
  await start(c, '720p');
  await playing(a, 2);
  await record('Assistindo 2');
  await start(a, '720p');
  await playing(b, 2);
  await wait(3000);
  await record('Assistindo 2 e transmitindo em 720p60 para 2, com prévia');
  await stop(b);
  await stop(c);
  await wait(3000);
  await record('Só transmitindo em 720p60 para 2, com prévia');
  await wake(a);
  await button(a, 'Ocultar prévia').click();
  await wait(3000);
  await record('Só transmitindo em 720p60 para 2, sem prévia');
  await stop(a);
  await start(a, '1080p');
  await playing(b, 1);
  await wait(4000);
  await record('Só transmitindo em 1080p60 para 2, sem prévia');
  await stop(a);
  await wait(6000);
  await record('Parado na sala, depois de tudo');
  console.table(rows);
}, server);
