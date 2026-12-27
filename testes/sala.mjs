// The room as it should look: whoever streams has a single tile, the order does not jump, the person's own tiles are
// dimmed, the source changes without stopping, and the sounds. Usage: node testes/sala.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { answer, button, createRoom, joinRoom, openApp, openBrowser, playing, run, Server, share, shots, step } from './apoio.mjs';

const server = await new Server(7822).start();
const pad = process.platform === 'win32' ? spawn('notepad.exe', { stdio: 'ignore' }) : null;
const tiles = (page) => page.evaluate(() => [...document.querySelectorAll('.quadro')].filter((q) => !q.inert).sort((a, b) => a.offsetTop - b.offsetTop || a.offsetLeft - b.offsetLeft).map((q) => q.getAttribute('aria-label')));
const names = (page, want) => page.waitForFunction((w) => JSON.stringify([...document.querySelectorAll('.quadro')].filter((q) => !q.inert).sort((a, b) => a.offsetTop - b.offsetTop || a.offsetLeft - b.offsetLeft).map((q) => q.getAttribute('aria-label'))) === w, JSON.stringify(want), { timeout: 8000 }).catch(async () => assert.deepEqual(await tiles(page), want));
/** Counts the notes played, without needing a sound output. */
const listen = (page) => page.evaluate(() => {
  window.notas = [];
  const start = OscillatorNode.prototype.start;
  OscillatorNode.prototype.start = function (at) {
    if (this.type === 'sine') window.notas.push(Math.round(this.frequency.value));
    return start.call(this, at);
  };
});
const heard = (page) => page.evaluate(() => window.notas.splice(0).join(' '));

const alive = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

await run(async () => {
  const ana = await openApp('ana', { server: server.url, size: [1280, 800], args: ['--use-fake-device-for-media-stream'] });
  const link = await createRoom(ana, 'Ana');
  await ana.getByText('Convide seus amigos').waitFor();
  await ana.screenshot({ path: join(shots, 'sala-convite.png') });
  // The bottom texts never go behind a tile, and the name sits in its corner, at any size.
  const tidy = async (page, when) => {
    for (const [w, h] of [[1180, 760], [1280, 800], [900, 900], [1600, 640], [560, 700]]) {
      await page.resize(w, h);
      await page.waitForTimeout(450);
      const bad = await page.evaluate(() => {
        const box = (e) => e.getBoundingClientRect();
        const out = [];
        for (const t of document.querySelectorAll('.vazio:not([hidden])')) for (const q of document.querySelectorAll('.quadro')) if (box(q).bottom > box(t).top && box(q).right > box(t).left && box(q).left < box(t).right) out.push(`${t.className} atrás de um quadro`);
        const c = box(document.querySelector('.relogio'));
        if (c.left > 20 || c.top > 20) out.push('relógio fora do canto');
        for (const q of document.querySelectorAll('.quadro.pessoa, .quadro.mini')) if (box(q).left < c.right && box(q).top < c.bottom) out.push('relógio em cima de um quadro');
        const card = document.querySelector('.convite:not([hidden])');
        if (card) {
          if (Math.abs(innerWidth - box(card).right - 16) > 2 || Math.abs(box(card).top - 16) > 2) out.push('convite fora do canto de cima');
          for (const b of document.querySelectorAll('.quadro button')) if (box(b).width && box(b).top < box(card).bottom && box(b).right > box(card).left) out.push('botão atrás do convite');
        }
        for (const q of document.querySelectorAll('.quadro.pessoa')) if (box(q).bottom - box(q.querySelector('.nome')).bottom > 12) out.push('nome longe do canto');
        return out;
      });
      assert.deepEqual(bad, [], `${when}, ${w}x${h}`);
    }
    await page.resize(1280, 800);
  };
  await tidy(ana, 'sozinha');
  await ana.locator('.quadro.pessoa').click();
  await tidy(ana, 'sozinha, com o quadro ampliado');
  await share(ana);
  await ana.locator('.quadro.minha.vivo').waitFor();
  await tidy(ana, 'sozinha, transmitindo');
  await ana.screenshot({ path: join(shots, 'sala-sozinha-transmitindo.png') });
  await button(ana, 'Parar transmissão').click();
  await answer(ana, 'Parar');
  await names(ana, ['Ana (você)']);
  await ana.screenshot({ path: join(shots, 'sala-sozinha.png') });
  if (await button(ana, 'Ver em grade').isVisible()) await button(ana, 'Ver em grade').click();
  await listen(ana);
  const bia = await openBrowser('bia');
  await joinRoom(bia, 'Bia', link);
  await names(ana, ['Ana (você)', 'Bia']);
  assert.equal(await ana.getByText('Convide seus amigos').isVisible(), false, 'o convite tem de sumir quando alguém entra');
  const code = await ana.locator('.codigo').textContent();
  assert.match(code, /^[B-Z2-9]{3} [B-Z2-9]{3}$/);
  assert.equal(await heard(ana), '392 587', 'alguém entrou: duas notas subindo');
  await tidy(ana, 'duas pessoas');
  await ana.locator('.quadro.pessoa').first().click();
  await tidy(ana, 'duas pessoas, com uma ampliada');
  await ana.waitForTimeout(400);
  await ana.screenshot({ path: join(shots, 'sala-duas.png') });
  await button(ana, 'Ver em grade').click();
  const caio = await openApp('caio', { server: server.url, size: [1280, 800] });
  await caio.getByLabel('Seu nome').fill('Caio');
  await button(caio, 'Entrar em uma sala').click();
  // Ouviu errado, e depois certo.
  await caio.keyboard.type('aaa 111');
  await caio.keyboard.press('Enter');
  await caio.getByText('Sala não encontrada').waitFor();
  await caio.keyboard.press('ControlOrMeta+A');
  await caio.keyboard.type(code.toLowerCase());
  await caio.keyboard.press('Enter');
  await names(ana, ['Ana (você)', 'Bia', 'Caio']);
  // The timer is the same for everyone, also for who arrived later.
  const clocks = await Promise.all([ana, bia, caio].map((p) => p.evaluate(() => document.querySelector('.relogio').textContent.split(':').reduce((t, n) => t * 60 + Number(n), 0))));
  assert.ok(clocks[0] > 5 && Math.max(...clocks) - Math.min(...clocks) <= 1, `relógios diferentes: ${clocks}`);

  // Whoever streams swaps the initial for the stream, in the same place.
  await heard(ana);
  await share(caio);
  await names(bia, ['Ana', 'Bia (você)', 'Transmissão de Caio']); // A single one: it opens large, with the thumbnails on top.
  assert.equal(await heard(ana), '440 554 831');
  await share(ana);
  await playing(bia, 2);
  await names(bia, ['Transmissão de Ana', 'Bia (você)', 'Transmissão de Caio']);
  await names(ana, ['Sua transmissão', 'Bia', 'Transmissão de Caio']);
  assert.equal(await ana.locator('.quadro.minha .nome').textContent(), 'Ana (você)');
  await button(ana, 'Ligar câmera').click();
  const box = ana.getByRole('dialog');
  await box.locator('video').evaluate((v) => new Promise((r) => (v.videoWidth ? r() : v.addEventListener('playing', r))));
  await box.getByRole('button', { name: 'Ligar câmera' }).click();
  await names(bia, ['Transmissão de Ana', 'Ana', 'Bia (você)', 'Transmissão de Caio']);
  await ana.waitForTimeout(1500);
  await ana.mouse.move(300, 750);
  await ana.waitForTimeout(500);
  await ana.screenshot({ path: join(shots, 'sala-aplicativo.png') });
  await bia.mouse.move(300, 700);
  await bia.waitForTimeout(300);
  await bia.screenshot({ path: join(shots, 'sala-navegador.png') });
  assert.equal(await ana.getByText('Convide seus amigos').isVisible(), false);
  step('entrar pelo código ditado, e cada pessoa num lugar só, com a câmera ao lado da transmissão dela');

  const seen = (page, sel) => page.locator(sel).first().evaluate((e) => Number(getComputedStyle(e).opacity));
  assert.ok((await seen(ana, '.quadro.minha')) < 0.9 && (await seen(ana, '.quadro.eu')) < 0.9);
  assert.equal(await seen(bia, '.quadro.tela[aria-label="Transmissão de Ana"]'), 1);
  const big = bia.locator('.quadro.tela[aria-label="Transmissão de Caio"]');
  await big.click();
  await bia.waitForTimeout(400);
  assert.match(await big.getAttribute('class'), /foco/);
  assert.equal(await big.evaluate((e) => getComputedStyle(e).cursor), 'pointer');
  await bia.screenshot({ path: join(shots, 'sala-foco.png') });
  await big.click({ position: { x: 300, y: 200 } });
  await bia.waitForTimeout(400);
  assert.doesNotMatch(await big.getAttribute('class'), /foco/);
  step('a mãozinha aparece no quadro ampliado, o clique diminui, e os próprios quadros ficam apagados');

  // Stop watching one without touching the other: it really stops arriving, and comes back whole.
  const [hers, his] = ['Ana', 'Caio'].map((n) => bia.locator(`.quadro.tela[aria-label="Transmissão de ${n}"]`));
  const viewers = () => ana.evaluate(() => /(\d+) espectador/.exec(document.querySelector('.barra').textContent)[1]);
  assert.equal(await viewers(), '2');
  await hers.hover();
  await hers.getByRole('button', { name: 'Parar de assistir' }).click();
  const resume = hers.getByRole('button', { name: 'Assistir transmissão' });
  await resume.waitFor();
  await ana.waitForFunction(() => /1 espectador/.test(document.querySelector('.barra').textContent), null, { timeout: 5000 });
  const mid = await hers.evaluate((q) => { const b = q.querySelector('.meio button').getBoundingClientRect(); const r = q.getBoundingClientRect(); return { dx: Math.abs(b.x + b.width / 2 - r.x - r.width / 2), dy: Math.abs(b.y + b.height / 2 - r.y - r.height / 2), h: b.height, still: Number(getComputedStyle(q.querySelector('.parada')).opacity), stream: q.querySelector('video').srcObject }; });
  assert.ok(mid.dx < 3 && mid.dy < 12 && mid.h >= 44 && mid.still > 0 && mid.still < 0.4 && !mid.stream, JSON.stringify(mid));
  assert.equal(await hers.locator('.volume').isVisible(), false);
  const other = await his.locator('video').evaluate((v) => v.currentTime);
  await bia.waitForTimeout(700);
  await bia.screenshot({ path: join(shots, 'sala-sem-assistir.png') });
  assert.ok((await his.locator('video').evaluate((v) => v.currentTime)) > other + 0.4, 'a outra transmissão parou');
  await resume.click();
  await playing(bia, 2);
  assert.equal(await viewers(), '2');
  assert.equal(await resume.count(), 0);
  step('parar de assistir uma transmissão e voltar, sem mexer na outra');

  // Changing the source: a button only for that, next to the one that stops. Nothing opens on hover.
  const video = '.quadro.tela[aria-label="Transmissão de Ana"] video';
  const state = () => bia.evaluate((s) => { const v = document.querySelector(s); return { t: v.currentTime, w: v.videoWidth, h: v.videoHeight }; }, video);
  assert.equal((await state()).w / (await state()).h > 1.7, true);
  const before0 = await ana.evaluate(() => document.querySelectorAll('.barra *').length);
  await button(ana, 'Parar transmissão').hover();
  await ana.waitForTimeout(700);
  assert.equal(await ana.evaluate(() => document.querySelectorAll('.barra *').length), before0, 'abriu algo sem clique');
  assert.equal(await ana.locator('dialog[open], [role=menu]').count(), 0);
  assert.match(await button(ana, 'Parar transmissão').getAttribute('class'), /ligado/);
  const trade = button(ana, 'Trocar janela ou tela');
  await trade.click();
  await ana.getByRole('dialog').getByText('Janela', { exact: true }).click();
  // On Windows the list belongs to the app: pick the first one.
  if (process.platform === 'win32') await ana.locator('.fonte').first().click({ timeout: 10_000 });
  // The notice about the sound sits in an icon, next to the name, and opens with the mouse or the keyboard.
  const about = ana.getByRole('dialog').getByRole('tooltip', { includeHidden: true });
  assert.equal(await about.evaluate((e) => getComputedStyle(e).visibility), 'hidden');
  await ana.getByRole('dialog').getByRole('button', { name: 'Sobre o som' }).focus();
  await ana.waitForTimeout(250);
  assert.equal(await about.evaluate((e) => getComputedStyle(e).visibility), 'visible');
  await ana.screenshot({ path: join(shots, 'sala-transmitir.png') });
  assert.equal(await ana.getByRole('dialog').getByLabel('Transmitir o som').isChecked(), true);
  const before = await state();
  const t0 = Date.now();
  await ana.getByRole('dialog').getByRole('button', { name: 'Trocar' }).click();
  await bia.waitForFunction((s) => { const v = document.querySelector(s); return v.videoWidth / v.videoHeight < 1.5; }, video, { timeout: 10_000 });
  await bia.waitForTimeout(1500);
  const after = await state();
  const lost = Date.now() - t0 - (after.t - before.t) * 1000;
  assert.ok(lost < 900, `o vídeo parou ${Math.round(lost)} ms na troca`);
  assert.equal(await ana.locator('dialog[open]').count(), 0);
  assert.equal(await trade.isEnabled(), true);
  step(`trocar a fonte por um botão próprio, sem derrubar quem assiste (parada de ${Math.max(0, Math.round(lost))} ms)`);

  // Changing cameras does not drop anyone's picture.
  await button(ana, 'Opções de câmera').click();
  await ana.getByRole('dialog').getByRole('button', { name: 'Aplicar' }).click();
  await bia.waitForTimeout(800);
  assert.equal(await bia.locator('.quadro.pessoa.vivo').count(), 1);

  await heard(ana);
  await button(caio, 'Parar transmissão').click();
  await answer(caio, 'Parar');
  await names(ana, ['Sua transmissão', 'Ana (você)', 'Bia', 'Caio']);
  assert.equal(await button(caio, 'Trocar janela ou tela').isVisible(), false, 'só aparece transmitindo');
  await button(caio, 'Sair da sala').click();
  await answer(caio, 'Sair');
  await names(ana, ['Sua transmissão', 'Ana (você)', 'Bia']);
  assert.equal(await heard(ana), '740 494 523 349');
  await button(ana, 'Configurações').click();
  await ana.getByRole('dialog').getByLabel('Efeitos sonoros').uncheck();
  await ana.getByRole('dialog').getByRole('button', { name: 'Fechar' }).click();
  await button(ana, 'Desligar câmera').click();
  await names(ana, ['Sua transmissão', 'Bia']);
  assert.equal(await heard(ana), '', 'tocou com os sons desligados');
  step('os sons acompanham a sala e podem ser desligados');

  // The system asked to close: streaming or not, it closes without asking, and leaves the room soon.
  const t1 = Date.now();
  process.kill(ana.pid, 'SIGTERM');
  // On Windows this kills at once, like a crash: the person shows as away within seconds.
  await bia.waitForFunction(() => document.querySelectorAll('.quadro').length === 1 || document.querySelector('.quadro.ausente'), null, { timeout: 15_000 });
  for (let i = 0; i < 40 && alive(ana.pid); i++) await bia.waitForTimeout(250);
  assert.equal(alive(ana.pid), false, 'o aplicativo ficou aberto');
  step(`fechar por fora não pergunta, e a sala percebe (${((Date.now() - t1) / 1000).toFixed(1)} s)`);
}, server);
pad?.kill();
process.exit();
