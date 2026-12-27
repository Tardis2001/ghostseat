// Deixa o aplicativo transmitindo e assistindo por muito tempo, para ver se a memória só cresce.
// Uso: node testes/uma-hora.mjs [minutos]
import { measure } from '../scripts/medir.mjs';
import { createRoom, joinRoom, openApp, openBrowser, playing, run, Server, share } from './apoio.mjs';

const minutes = Number(process.argv[2] ?? 60);
const server = await new Server(7817).start();
await run(async () => {
  const ana = await openApp('ana', { server: server.url, size: [1280, 800] });
  const link = await createRoom(ana, 'Ana');
  const jonas = await openApp('jonas', { server: server.url, size: [1280, 800] });
  await jonas.getByLabel('Seu nome').fill('Jonas');
  await jonas.getByRole('button', { name: 'Entrar em uma sala' }).click();
  await jonas.keyboard.type(link);
  await jonas.keyboard.press('Enter');
  await jonas.getByText('Jonas (você)').waitFor();
  const bia = await openBrowser('bia');
  await joinRoom(bia, 'Bia', link);
  await share(ana);
  await share(jonas);
  await playing(bia, 2);
  const seen = [];
  for (let m = 0; m <= minutes; m += 5) {
    if (m) await ana.waitForTimeout(5 * 60_000 - 10_000);
    await playing(bia, 2);
    await playing(ana);
    const r = await measure(ana.pid, 10);
    seen.push(r.memoriaMB);
    console.log(`${String(m).padStart(3)} min: ${r.memoriaMB} MB, ${r.cpuPct}% do processador`);
  }
  const grew = seen.at(-1) - Math.min(...seen.slice(1, 4));
  console.log(`cresceu ${grew} MB desde os primeiros minutos`);
}, server);
