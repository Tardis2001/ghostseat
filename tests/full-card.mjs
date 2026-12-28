// A game fills the graphics card and frames go missing: the app warns and changes nothing by itself. Only the button
// of the warning lowers the quality. Usage: node tests/full-card.mjs
import assert from 'node:assert/strict';
import { button, createRoom, joinRoom, openApp, openBrowser, playing, run, Server, share, step } from './support.mjs';

const server = await new Server(7888).start();
const size = (page) => page.evaluate(() => document.querySelector('.tile.stream video').videoHeight);
await run(async () => {
  const ana = await openApp('ana', { server: server.url, env: { GHOSTSEAT_TEST_FPS: '20' } });
  const link = await createRoom(ana, 'Ana');
  const bia = await openBrowser('bia');
  await joinRoom(bia, 'Bia', link);
  // On a machine without a card, it is the CPU that does not keep up. The notice leaves by itself, and a slow machine may
  // still be connecting the viewer when it shows.
  const warning = ana.getByText(/A GPU está no limite|A CPU não acompanha/);
  const warned = warning.waitFor({ timeout: 90_000 });
  await share(ana, { quality: '720p60' });
  await Promise.all([warned, playing(bia)]).catch(async (e) => {
    console.log(await ana.evaluate(async () => (await import('/js/log.mjs')).logText().split('\n').slice(-25).join('\n')));
    throw e;
  });
  await ana.waitForTimeout(25_000);
  assert.equal(await size(bia), 720, 'the picture shrank by itself');
  assert.equal(await ana.getByText('Qualidade reduzida').count(), 0);
  step('with the card full, it warns and changes nothing');

  // A new stream starts at the chosen quality, and there the button lowers it.
  await ana.mouse.move(400, 300);
  await button(ana, 'Parar transmissão').click();
  await ana.getByRole('dialog').getByRole('button', { name: 'Parar', exact: true }).click();
  await share(ana, { quality: '720p60' });
  await ana.getByRole('button', { name: 'Mudar para 720p 30 FPS' }).click({ timeout: 40_000 });
  assert.equal(await warning.count(), 0, 'the warning leaves with the click');
  await ana.locator('.tile.mine').getByText('720p 30 FPS').waitFor({ state: 'attached', timeout: 15_000 });
  assert.equal(await size(bia), 720);
  step('the button of the warning lowers it, and only it');
}, server);
process.exit();
