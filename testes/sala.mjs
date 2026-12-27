// A sala como ela deve parecer: quem transmite tem um quadro só, a ordem não pula, os próprios quadros
// ficam apagados, o menu troca a fonte sem parar, e os sons. Uso: node testes/sala.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { answer, button, createRoom, joinRoom, openApp, openBrowser, playing, run, Server, share, shots, step } from './apoio.mjs';

const server = await new Server(7822).start();
const pad = process.platform === 'win32' ? spawn('notepad.exe', { stdio: 'ignore' }) : null;
const tiles = (page) => page.evaluate(() => [...document.querySelectorAll('.quadro')].filter((q) => !q.inert).sort((a, b) => a.offsetTop - b.offsetTop || a.offsetLeft - b.offsetLeft).map((q) => q.getAttribute('aria-label')));
const names = (page, want) => page.waitForFunction((w) => JSON.stringify([...document.querySelectorAll('.quadro')].filter((q) => !q.inert).sort((a, b) => a.offsetTop - b.offsetTop || a.offsetLeft - b.offsetLeft).map((q) => q.getAttribute('aria-label'))) === w, JSON.stringify(want), { timeout: 8000 }).catch(async () => assert.deepEqual(await tiles(page), want));
/** Conta as notas tocadas, sem precisar de uma saída de som. */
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
  await ana.getByText('Chame os seus amigos').waitFor();
  await ana.screenshot({ path: join(shots, 'sala-convite.png') });
  // Os textos de baixo nunca ficam atrás de um quadro, e o nome fica no canto dele, em qualquer tamanho.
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
  await button(ana, 'Parar de transmitir').click();
  await answer(ana, 'Parar');
  await names(ana, ['Ana (você)']);
  await ana.screenshot({ path: join(shots, 'sala-sozinha.png') });
  if (await button(ana, 'Ver todos').isVisible()) await button(ana, 'Ver todos').click();
  await listen(ana);
  const bia = await openBrowser('bia');
  await joinRoom(bia, 'Bia', link);
  await names(ana, ['Ana (você)', 'Bia']);
  assert.equal(await ana.getByText('Chame os seus amigos').isVisible(), false, 'o convite tem de sumir quando alguém entra');
  const code = await ana.locator('.codigo').textContent();
  assert.match(code, /^[B-Z2-9]{3} [B-Z2-9]{3}$/);
  assert.equal(await heard(ana), '392 587', 'alguém entrou: duas notas subindo');
  await tidy(ana, 'duas pessoas');
  await ana.locator('.quadro.pessoa').first().click();
  await tidy(ana, 'duas pessoas, com uma ampliada');
  await ana.waitForTimeout(400);
  await ana.screenshot({ path: join(shots, 'sala-duas.png') });
  await button(ana, 'Ver todos').click();
  const caio = await openApp('caio', { server: server.url, size: [1280, 800] });
  await caio.getByLabel('Seu nome').fill('Caio');
  await button(caio, 'Entrar numa sala').click();
  // Ouviu errado, e depois certo.
  await caio.keyboard.type('aaa 111');
  await caio.keyboard.press('Enter');
  await caio.getByText('Nenhuma sala com esse código').waitFor();
  await caio.keyboard.press('ControlOrMeta+A');
  await caio.keyboard.type(code.toLowerCase());
  await caio.keyboard.press('Enter');
  await names(ana, ['Ana (você)', 'Bia', 'Caio']);
  // O relógio é o mesmo para todos, também para quem chegou depois.
  const clocks = await Promise.all([ana, bia, caio].map((p) => p.evaluate(() => document.querySelector('.relogio').textContent.split(':').reduce((t, n) => t * 60 + Number(n), 0))));
  assert.ok(clocks[0] > 5 && Math.max(...clocks) - Math.min(...clocks) <= 1, `relógios diferentes: ${clocks}`);

  // Quem transmite troca a inicial pela transmissão, no mesmo lugar.
  await heard(ana);
  await share(caio);
  await names(bia, ['Ana', 'Bia (você)', 'Transmissão de Caio']); // Uma só: abre grande, com as miniaturas em cima.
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
  assert.equal(await ana.getByText('Chame os seus amigos').isVisible(), false);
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

  // Trocar a fonte: pelo mouse e pelo teclado, com o vídeo sem parar.
  const video = '.quadro.tela[aria-label="Transmissão de Ana"] video';
  const state = () => bia.evaluate((s) => { const v = document.querySelector(s); return { t: v.currentTime, w: v.videoWidth, h: v.videoHeight }; }, video);
  assert.equal((await state()).w / (await state()).h > 1.7, true);
  await button(ana, 'Parar de transmitir').hover();
  const item = ana.getByRole('menuitem', { name: 'Trocar o que está transmitindo' });
  await item.waitFor();
  assert.match(await button(ana, 'Parar de transmitir').getAttribute('class'), /ligado/);
  assert.equal(await ana.getByRole('menuitem', { name: 'Parar de transmitir' }).isVisible(), true);
  await ana.screenshot({ path: join(shots, 'sala-menu.png') });
  await item.click();
  await ana.getByRole('dialog').getByText('Janela', { exact: true }).click();
  // No Windows a lista é do aplicativo: escolhe a primeira.
  if (process.platform === 'win32') await ana.locator('.fonte').first().click({ timeout: 10_000 });
  const before = await state();
  const t0 = Date.now();
  await ana.getByRole('dialog').getByRole('button', { name: 'Trocar' }).click();
  await bia.waitForFunction((s) => { const v = document.querySelector(s); return v.videoWidth / v.videoHeight < 1.5; }, video, { timeout: 10_000 });
  await bia.waitForTimeout(1500);
  const after = await state();
  const lost = Date.now() - t0 - (after.t - before.t) * 1000;
  assert.ok(lost < 900, `o vídeo parou ${Math.round(lost)} ms na troca`);
  assert.equal(await ana.locator('dialog[open]').count(), 0);
  await button(ana, 'Opções da transmissão').focus();
  await ana.keyboard.press('Enter');
  await item.waitFor();
  assert.equal(await item.evaluate((e) => e === document.activeElement), true);
  await ana.keyboard.press('Escape');
  await item.waitFor({ state: 'hidden' });
  step(`trocar a fonte pelo menu, sem derrubar quem assiste (parada de ${Math.max(0, Math.round(lost))} ms)`);

  // Trocar de câmera não derruba a imagem de ninguém.
  await button(ana, 'Escolher a câmera').click();
  await ana.getByRole('dialog').getByRole('button', { name: 'Usar esta' }).click();
  await bia.waitForTimeout(800);
  assert.equal(await bia.locator('.quadro.pessoa.vivo').count(), 1);

  await heard(ana);
  await button(caio, 'Parar de transmitir').click();
  await answer(caio, 'Parar');
  await names(ana, ['Sua transmissão', 'Ana (você)', 'Bia', 'Caio']);
  await button(caio, 'Sair').click();
  await answer(caio, 'Sair');
  await names(ana, ['Sua transmissão', 'Ana (você)', 'Bia']);
  assert.equal(await heard(ana), '740 494 523 349');
  await button(ana, 'Configurações').click();
  await ana.getByRole('dialog').getByLabel('Sons da sala').uncheck();
  await ana.getByRole('dialog').getByRole('button', { name: 'Fechar' }).click();
  await button(ana, 'Desligar câmera').click();
  await names(ana, ['Sua transmissão', 'Bia']);
  assert.equal(await heard(ana), '', 'tocou com os sons desligados');
  step('os sons acompanham a sala e podem ser desligados');

  // O sistema mandou fechar: transmitindo ou não, fecha sem perguntar, e some da sala logo.
  const t1 = Date.now();
  process.kill(ana.pid, 'SIGTERM');
  // No Windows isto mata na hora, como uma queda: a pessoa aparece apagada em segundos.
  await bia.waitForFunction(() => document.querySelectorAll('.quadro').length === 1 || document.querySelector('.quadro.ausente'), null, { timeout: 15_000 });
  for (let i = 0; i < 40 && alive(ana.pid); i++) await bia.waitForTimeout(250);
  assert.equal(alive(ana.pid), false, 'o aplicativo ficou aberto');
  step(`fechar por fora não pergunta, e a sala percebe (${((Date.now() - t1) / 1000).toFixed(1)} s)`);
}, server);
pad?.kill();
process.exit();
