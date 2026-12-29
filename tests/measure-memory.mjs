// Where the memory of the app goes, process by process, in each situation. It changes nothing, and fails nothing.
// Usage: node tests/measure-memory.mjs
import { button, createRoom, joinRoom, openApp, openBrowser, playing, run, Server, share } from './support.mjs';

const server = await new Server(7829).start();
await run(async () => {
  const ana = await openApp('ana', { server: server.url, size: [1100, 720], env: process.env.CI ? { GHOSTSEAT_TEST_IMAGE: '' } : {} });
  await ana.evaluate(() => window.ghostseat.engine.listen((m) => m.ev === 'stats' && (window.engineMB = m.usage?.memMB)));
  const rows = [];
  const look = async (name) => {
    await ana.waitForTimeout(5000);
    const all = await ana.processes();
    const by = {};
    for (const p of all) by[p.type] = (by[p.type] ?? 0) + (p.own || p.now);
    const engine = await ana.evaluate(() => window.engineMB ?? 0);
    rows.push({ name, ...by, engine, total: Object.values(by).reduce((a, b) => a + b, 0) + engine });
  };
  await look('first screen');
  const link = await createRoom(ana, 'Ana');
  await look('in a room, alone');
  const bia = await openBrowser('bia');
  await joinRoom(bia, 'Bia', link);
  await share(ana, { quality: '1080p' });
  await playing(bia);
  await look('streaming, with the preview');
  await ana.mouse.move(300, 300);
  await ana.mouse.move(320, 320);
  await button(ana, 'Ocultar prévia').click();
  await look('streaming, no preview');
  await ana.mouse.move(300, 300);
  await ana.mouse.move(320, 320);
  await button(ana, 'Parar transmissão').click();
  await ana.getByRole('dialog').getByRole('button', { name: 'Parar' }).click();
  await ana.evaluate(() => (window.engineMB = 0));
  await look('after the stream');
  for (const r of rows) console.log('MEMORY', JSON.stringify(r));
}, server);
