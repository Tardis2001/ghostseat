// Clicks of real people: anywhere on the button, holding a little, and many times
// seguidas. Uso: node tests/clicks.mjs
import assert from 'node:assert/strict';
import { button, createRoom, joinRoom, openApp, openBrowser, playing, run, Server, share, step, wholeButtons } from './support.mjs';

const server = await new Server(7813).start();

/** Clicks on nine points of the element, holding the mouse button for `hold` ms. */
async function everywhere(page, locator, hold, check) {
  for (const fy of [0.15, 0.5, 0.85]) {
    for (const fx of [0.15, 0.5, 0.85]) {
      const box = await locator.boundingBox();
      assert.ok(box, 'the button is gone');
      await page.mouse.move(box.x + box.width * fx, box.y + box.height * fy);
      await page.mouse.down();
      await page.waitForTimeout(hold);
      await page.mouse.up();
      await check(`${Math.round(fx * 100)}% x ${Math.round(fy * 100)}%`);
    }
  }
}
const focused = (page) => page.evaluate(() => document.querySelector('.tile.focus')?.getAttribute('aria-label') ?? null);

await run(async () => {
  const ana = await openApp('ana', { server: server.url, size: [1280, 800] });
  const link = await createRoom(ana, 'Ana');
  const bia = await openBrowser('bia');
  await joinRoom(bia, 'Bia', link);
  await share(ana);
  await playing(bia);
  await ana.locator('.tile.mine.live').waitFor();

  // The preview button never enlarges the tile behind it, and each click counts as one.
  const eye = ana.getByRole('button', { name: / prévia$/ });
  let shown = true;
  for (const hold of [0, 250]) {
    await everywhere(ana, eye, hold, async (where) => {
      shown = !shown;
      assert.equal(await focused(ana), null, `clicking the preview at ${where} enlarged the tile`);
      assert.equal(await eye.getAttribute('aria-label'), shown ? 'Ocultar prévia' : 'Mostrar prévia', `the click at ${where} did not count`);
    });
  }
  step('the preview button answers anywhere on it and does not trigger the tile');

  // Nothing on screen is rebuilt without a reason: a button swapped in the middle of a click would lose the click. A
  // notice may leave or change, but what stays the same has to be the same element.
  const redone = await ana.evaluate(async () => {
    const all = [...document.querySelectorAll('.tile button, .tile input, .bar button')];
    await new Promise((r) => setTimeout(r, 3500));
    return all.filter((e) => !e.isConnected && [...document.querySelectorAll(e.localName)].some((o) => o.outerHTML === e.outerHTML)).map((e) => e.outerHTML.slice(0, 90));
  });
  assert.deepEqual(redone, [], 'rebuilt with the screen still');
  const moved = await ana.evaluate(async () => {
    const { h, keep } = await import('/js/ui/dom.mjs');
    const row = (t) => h('p', {}, t);
    const el = h('div');
    document.body.append(el);
    keep(el, ['a', 'b', 'c'].map(row));
    const [a, b, c] = el.children;
    const seen = new MutationObserver(() => {});
    seen.observe(el, { childList: true });
    keep(el, ['novo', 'a', 'x', 'c'].map(row));
    const touched = seen.takeRecords().flatMap((r) => [...r.addedNodes, ...r.removedNodes]);
    const out = { text: [...el.children].map((e) => e.textContent).join(' '), still: !touched.includes(a) && !touched.includes(c), gone: !b.isConnected };
    el.remove();
    return out;
  });
  assert.deepEqual(moved, { text: 'novo a x c', still: true, gone: true }, 'a new notice disturbed the others');
  step('buttons are not rebuilt while the stream runs');

  const before = await focused(bia);
  const mute = bia.getByRole('button', { name: /^(Silenciar|Ativar som)$/ });
  let muted = false;
  await bia.mouse.move(600, 300);
  await everywhere(bia, mute, 60, async (where) => {
    muted = !muted;
    assert.equal(await bia.evaluate(() => document.querySelector('.tile.stream video').muted), muted, `muting at ${where} did not count`);
    assert.equal(await focused(bia), before, `muting at ${where} disturbed the tile`);
  });
  step('mute answers anywhere on it');

  // Many clicks in a row: the last state is the one of the last click, and nothing freezes.
  const person = ana.locator('.tile.person', { hasText: 'Bia' });
  for (let i = 0; i < 9; i++) {
    const box = await person.boundingBox();
    await ana.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await ana.waitForTimeout(330);
  }
  assert.match(await focused(ana), /Bia/, 'nine clicks should end with the tile enlarged');
  const back = button(ana, 'Ver em grade');
  await back.click();
  assert.equal(await focused(ana), null);
  await ana.waitForTimeout(400); // The tiles are still moving.
  const box = await person.boundingBox();
  await ana.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await ana.waitForTimeout(400);
  assert.equal(await focused(ana), null, 'two clicks are two answers: enlarge and shrink');
  // In the middle of the animation the click already counts.
  await ana.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  assert.match(await focused(ana), /Bia/);
  await ana.waitForTimeout(60);
  await ana.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  assert.equal(await focused(ana), null, 'the click during the animation did not count');
  step('every click counts at once, also during the animation');

  // Opening two confirmation dialogs on top of each other would be a button that "does not answer".
  const exit = await button(ana, 'Sair da sala').boundingBox();
  for (let i = 0; i < 4; i++) await ana.mouse.click(exit.x + 10, exit.y + 10, { delay: 10 });
  assert.ok((await ana.locator('dialog[open]').count()) <= 1);
  await ana.keyboard.press('Escape');
  await ana.waitForTimeout(100);
  assert.equal(await ana.locator('dialog[open]').count(), 0);
  step('clicking Leave many times opens a single question');

  // Every visible control gets the click in the centre and at the edges: nothing sits on top of it.
  for (const [who, page] of Object.entries({ ana, bia })) {
    await page.mouse.move(400, 300);
    await page.mouse.move(420, 320);
    const covered = await page.evaluate(() => {
      const bad = [];
      for (const b of document.querySelectorAll('.bar button, .tile button')) {
        const r = b.getBoundingClientRect();
        if (!r.width || getComputedStyle(b).visibility === 'hidden') continue;
        for (const [fx, fy] of [[0.5, 0.5], [0.2, 0.5], [0.8, 0.5], [0.5, 0.12], [0.5, 0.88]]) {
          const top = document.elementFromPoint(r.x + r.width * fx, r.y + r.height * fy);
          if (!b.contains(top)) bad.push(`${b.getAttribute('aria-label')} em ${fx},${fy}: ${top?.className}`);
        }
      }
      return bad;
    });
    assert.deepEqual(covered, [], `${who}: controles cobertos`);
  }
  assert.deepEqual(await wholeButtons(ana), [], 'a button does two things');
  await ana.locator('.tile.mine').click({ position: { x: 200, y: 200 } });
  await ana.waitForTimeout(400);
  assert.deepEqual(await wholeButtons(ana), [], 'a button does two things, with a tile enlarged');
  assert.deepEqual(await wholeButtons(bia), [], 'a button does two things, on the page');
  step('no control is covered by something else, and each button is one over its whole area');
}, server);
