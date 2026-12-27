// Hiding a video and showing it again, with someone else watching the same version of it: the picture has to come back
// whole. A white ball moves over black. If a full frame is missing, pieces of it are left behind.
// Uso: node tests/hide-and-show.mjs
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { button, createRoom, joinRoom, openApp, openBrowser, playing, run, Server, share, shots, step } from './support.mjs';

const server = await new Server(7819).start();

/** How much of the picture is bright, in each frame, for `ms`. The ball always takes the same amount. */
const lit = (page, ms) => page.evaluate(async (ms) => {
  const v = document.querySelector('.tile.stream video');
  const g = new OffscreenCanvas(320, 180).getContext('2d', { willReadFrequently: true });
  const out = [];
  let worst = { n: 0, png: '' };
  const end = performance.now() + ms;
  await new Promise((done) => {
    const each = () => {
      g.drawImage(v, 0, 0, 320, 180);
      const d = g.getImageData(0, 0, 320, 180).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] > 60) n++;
      out.push(n);
      if (n > worst.n) worst = { n, image: g.getImageData(0, 0, 320, 180) };
      if (performance.now() < end) v.requestVideoFrameCallback(each);
      else done();
    };
    v.requestVideoFrameCallback(each);
  });
  const c = new OffscreenCanvas(320, 180);
  c.getContext('2d').putImageData(worst.image, 0, 0);
  const bytes = new Uint8Array(await (await c.convertToBlob()).arrayBuffer());
  return { out, png: [...bytes] };
}, ms);

await run(async () => {
  const ana = await openApp('ana', { server: server.url, env: { GHOSTSEAT_TEST_IMAGE: 'ball' } });
  const link = await createRoom(ana, 'Ana');
  const [bia, caio] = [await openBrowser('bia'), await openBrowser('caio')];
  await joinRoom(bia, 'Bia', link);
  await joinRoom(caio, 'Caio', link);
  await share(ana);
  await Promise.all([playing(bia), playing(caio)]);
  // Both see the stream as a thumbnail: the light version does not stop when Bia hides it.
  for (const [p, n] of [[bia, 'Bia'], [caio, 'Caio']]) await p.locator('.tile.person', { hasText: n }).click();
  await bia.waitForTimeout(1500);
  const usual = Math.max(...(await lit(bia, 1500)).out);
  assert.ok(usual > 20, 'the ball does not show');
  let worst = 0;
  for (let i = 0; i < 5; i++) {
    await button(bia, 'Ocultar participantes').click();
    await bia.waitForTimeout(700 + i * 130);
    await button(bia, 'Mostrar participantes').click();
    const seen = await lit(bia, 1200);
    if (Math.max(...seen.out) > worst) writeFileSync(join(shots, 'esconder.png'), Buffer.from(seen.png));
    worst = Math.max(worst, ...seen.out);
  }
  console.log(`  bright area: usual ${usual}, worst on the way back ${worst}`);
  assert.ok(worst < usual * 1.4, 'pieces of the old picture were left');
  step('hiding and showing a video leaves no pieces of the old picture');
}, server);
