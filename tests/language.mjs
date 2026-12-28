// The interface in both languages: it starts in the one of the system, the button changes it, and the choice stays. In
// English, no Portuguese shows anywhere. Usage: node tests/language.mjs
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { button, openApp, openBrowser, openHost, playing, run, Server, shots, step } from './support.mjs';

const server = await new Server(7894, { GHOSTSEAT_DATA_DIR: mkdtempSync(join(tmpdir(), 'ghostseat-language-')) }).start();
const PT = /[ãõçáéíóúâêô]|\b(?:de|da|para|uma|não|pessoas?|sala|abertas?|transmitir|sair|cancelar|fechar|senha|nome|som|janela|tela)\b/i;
/** Everything a person can read or hear on the page: text, names of buttons, notes. */
const words = (page) => page.evaluate(() => {
  const out = [document.title];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) if (!walk.currentNode.parentElement.closest('.language, option')) out.push(walk.currentNode.data);
  for (const el of document.querySelectorAll('[aria-label],[title],[placeholder],[aria-valuetext]')) for (const a of ['aria-label', 'title', 'placeholder', 'aria-valuetext']) if (el.hasAttribute(a)) out.push(el.getAttribute(a));
  return out.map((t) => t.trim()).filter(Boolean);
});
const english = async (page, where) => {
  await page.waitForTimeout(450);
  assert.deepEqual((await words(page)).filter((t) => PT.test(t)), [], where);
  const over = await page.evaluate(() => [...document.querySelectorAll('.btn, dialog, .card, .row, .bar')].filter((e) => e.checkVisibility() && e.scrollWidth > e.clientWidth + 1).map((e) => e.innerText.slice(0, 60)));
  assert.deepEqual(over, [], `it does not fit: ${where}`);
  await page.screenshot({ path: join(shots, `english-${where}.png`) });
};
const EN = { GHOSTSEAT_TEST_LANG: 'en-US' };

await run(async () => {
  const ana = await openApp('ana', { server: server.url, size: [1100, 800], env: EN });
  await button(ana, 'Create room').waitFor();
  await english(ana, 'home');
  assert.equal(await ana.evaluate(() => document.documentElement.lang), 'en-US');
  await button(ana, 'Português').click();
  await button(ana, 'Criar sala').waitFor();
  await ana.reload();
  await button(ana, 'Criar sala').waitFor();
  await button(ana, 'Configurações').click();
  await ana.getByLabel('Idioma').selectOption('en');
  await button(ana, 'Create room').waitFor();
  step('the app starts in the language of the system, changes in one click, and remembers');

  await button(ana, 'Settings').click();
  await ana.getByRole('dialog').getByText('Advanced', { exact: true }).click();
  await english(ana, 'settings');
  await ana.keyboard.press('Escape');
  await button(ana, 'Change server').click();
  await english(ana, 'server');
  await ana.keyboard.press('Escape');
  await ana.waitForTimeout(300);
  await ana.getByLabel('Your name').fill('Ana');
  await button(ana, 'Create room').click();
  await button(ana, 'Copy link').waitFor();
  await english(ana, 'alone');
  const link = await ana.locator('[data-link]').getAttribute('data-link');

  const bia = await openBrowser('bia', { locale: 'es-AR' });
  await bia.goto(link);
  await english(bia, 'join');
  await bia.getByLabel('Your name').fill('Bia');
  await button(bia, 'Join').click();
  await button(bia, 'Copy link').waitFor();
  await button(ana, 'Stream').click();
  await english(ana, 'share');
  const box = ana.getByRole('dialog');
  await box.getByText('Whole screen', { exact: true }).click();
  await english(ana, 'share-screen');
  await box.getByRole('button', { name: 'Stream', exact: true }).click();
  await playing(bia);
  await bia.mouse.move(400, 300);
  await bia.locator('.tile.stream').getByRole('button', { name: 'Quality', exact: true }).click();
  await english(bia, 'watching');
  await bia.keyboard.press('Escape');
  await ana.mouse.move(400, 300);
  await button(ana, 'Settings').click();
  assert.ok(await ana.getByLabel('Language').isDisabled(), 'inside a room, changing would take the person out');
  await ana.getByLabel('Stream statistics').check();
  await english(ana, 'room-settings');
  await ana.keyboard.press('Escape');
  await ana.waitForTimeout(2500);
  await english(ana, 'streaming');
  await ana.mouse.move(420, 310);
  await button(ana, 'Leave room').click();
  await english(ana, 'leave');
  await ana.getByRole('dialog').getByRole('button', { name: 'Leave', exact: true }).click();
  await button(ana, 'Create room').waitFor();
  step('a whole call in English, in the app and in a browser of another language');

  const caio = await openBrowser('caio', { locale: 'pt-BR' });
  await caio.goto(server.url);
  await button(caio, 'Entrar em uma sala').waitFor();
  await button(caio, 'English').click();
  await button(caio, 'Join a room').waitFor();
  await english(caio, 'page');
  // On a phone too: the card must not cover the button.
  await caio.setViewportSize({ width: 390, height: 640 });
  await button(caio, 'Português').click({ timeout: 3000 });
  await button(caio, 'Entrar em uma sala').waitFor();
  step('the page follows the browser, and changes');

  const host = await openHost({ dir: mkdtempSync(join(tmpdir(), 'ghostseat-language-')), env: EN });
  await host.getByRole('heading', { name: 'Ghostseat Server' }).waitFor();
  await english(host, 'host');
  await button(host, 'Add group').click();
  await english(host, 'group');
  await host.getByRole('dialog').getByLabel('Name').fill('Friends');
  await button(host.getByRole('dialog'), 'Add').click();
  await host.waitForTimeout(400);
  for (const [name, where] of [['Change limits', 'limits'], ['Download copy', 'copy'], ['Restore', 'restore'], ['Panel password', 'password']]) {
    await button(host, name).click();
    await english(host, where);
    await host.keyboard.press('Escape');
    await host.waitForTimeout(300);
  }
  await host.getByText('Own domain', { exact: true }).click();
  await english(host, 'domain');
  await host.keyboard.press('Escape');
  await host.waitForTimeout(300);
  await button(host, 'Português').click();
  await button(host, 'Adicionar grupo').waitFor();
  await host.reload();
  await button(host, 'Adicionar grupo').waitFor();
  step('the server app and its panel, in both');

  const admin = await openBrowser('admin', { locale: 'en-GB' });
  await admin.goto(`${server.url}/admin`);
  await admin.getByText('This panel has no password yet').waitFor();
  await english(admin, 'panel');
  step('the panel in the browser');
}, server);
process.exit();
