// End-to-end test, without opening a window or making a sound: two apps and a browser in the same room, with the
// real engine. Usage: node testes/ponta-a-ponta.mjs [address of the server]
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { answer, button, createRoom, openApp, openBrowser, playing, run, Server, share, shots, step } from './apoio.mjs';

const own = process.argv[2] ? null : await new Server(7811).start();
const server = process.argv[2] ?? own.url;

await run(async () => {
  const ana = await openApp('ana', { server, size: [1180, 760] });
  const room = await createRoom(ana, 'Ana', 'gato');
  await button(ana, 'Copiar link').click();
  await ana.getByText('Link copiado').waitFor();
  step('Ana criou a sala com senha');

  const jonas = await openApp('jonas', { server });
  await jonas.getByLabel('Seu nome').fill('Ana');
  await button(jonas, 'Entrar em uma sala').click();
  assert.match(room, /\/s\/[a-z2-9-]{14}$/);
  // By keyboard, like a person does.
  await jonas.keyboard.type(room);
  await jonas.keyboard.press('Enter');
  await jonas.getByLabel('Senha da sala').click();
  await jonas.keyboard.type('gato');
  await jonas.keyboard.press('Enter');
  await jonas.getByText('Ana (2) (você)').waitFor();
  step('outra pessoa com o mesmo nome entrou pelo link e com a senha');

  const web = await openBrowser('web');
  await web.goto(room);
  await web.getByLabel('Seu nome').fill('Bia');
  await web.getByLabel('Senha da sala').fill('gato');
  await button(web, 'Entrar').click();
  await web.getByText('Bia (você)').waitFor();
  step('Bia entrou pelo navegador');

  await share(ana);
  await Promise.all([playing(jonas), playing(web)]);
  await ana.getByText('2 espectadores').waitFor();
  assert.equal(await web.locator('.quadro.foco.tela').count(), 1, 'uma transmissão só já deveria abrir grande');
  await web.screenshot({ path: join(shots, 'navegador-1.png') });
  if (process.platform === 'linux') {
    // The test bars have the seven colours. Swapped channels once went unnoticed.
    const seen = await web.evaluate(() => {
      const v = document.querySelector('.quadro.tela video');
      const c = new OffscreenCanvas(v.videoWidth, v.videoHeight).getContext('2d');
      c.drawImage(v, 0, 0);
      const names = new Set();
      for (let x = 8; x < v.videoWidth; x += 16) names.add([...c.getImageData(x, 100, 1, 1).data].slice(0, 3).map((n) => (n > 200 ? 'F' : n < 55 ? '0' : '?')).join(''));
      return [...names].filter((n) => !n.includes('?')).sort().join(' ');
    });
    assert.equal(seen, '00F 0F0 0FF F00 F0F FF0 FFF', `cores: ${seen}`);
    step('as cores chegam certas');
    await ana.waitForFunction(() => document.querySelector('.quadro.minha.vivo video')?.videoWidth > 0);
    await ana.getByText('2 espectadores').waitFor();
    await ana.screenshot({ path: join(shots, 'previa.png') });
    step('quem transmite vê a prévia, e ela não conta como pessoa');
  }
  step('Ana transmite, e os dois assistem');

  await share(jonas, { quality: '1080p' });
  await Promise.all([playing(ana), playing(web, 2)]);
  step('dois transmitem ao mesmo tempo e se assistem');
  await web.waitForTimeout(3500);
  for (const [n, p] of Object.entries({ ana, jonas, web })) console.log(`  ${n}:`, await p.evaluate(() => [...document.querySelectorAll('.quadro video')].filter((v) => v.videoWidth).map((v) => `${v.videoWidth}x${v.videoHeight}`).join(' ')));
  await web.screenshot({ path: join(shots, 'navegador-2.png') });
  await ana.screenshot({ path: join(shots, 'aplicativo.png') });

  // Clicking someone who is only watching also enlarges them, and the streams become thumbnails.
  await web.locator('.quadro.pessoa', { hasText: 'Bia' }).click();
  await web.waitForTimeout(500);
  assert.equal(await web.locator('.quadro.pessoa.foco').count(), 1);
  assert.equal(await web.locator('.quadro.tela.mini').count(), 2);
  await web.screenshot({ path: join(shots, 'navegador-3.png') });
  await web.locator('.quadro.tela').first().click();
  await web.waitForTimeout(500);
  await web.screenshot({ path: join(shots, 'navegador-4.png') });
  const boxOf = (l) => l.boundingBox();
  const big = await boxOf(web.locator('.quadro.tela.foco'));
  assert.ok(big.width * big.height > 0.6 * 1280 * 720, 'a transmissão clicada deveria ocupar a maior parte');
  await button(web, 'Ocultar participantes').click();
  await web.waitForTimeout(400);
  assert.ok((await boxOf(web.locator('.quadro.tela.foco'))).height > big.height);
  await button(web, 'Ver em grade').click();
  await playing(web, 2);
  step('clicar num quadro amplia, e dá para esconder os participantes');

  await button(web, 'Transmitir').click();
  const box = web.getByRole('dialog');
  await box.getByText('Transmita pelo aplicativo').waitFor();
  // On Windows it is a download. On Linux it is a command for the terminal.
  if (process.platform === 'win32') assert.match(await box.getByRole('link', { name: 'Baixar aplicativo' }).getAttribute('href'), /releases\/latest\/download\/Ghostseat-Setup.exe$/);
  else {
    await box.getByRole('button', { name: 'Baixar aplicativo' }).click();
    const help = web.locator('dialog[open]').last();
    assert.match(await help.locator('.comando').textContent(), /^flatpak install --user https:\/\/\S+\.flatpakref$/);
    await web.waitForTimeout(300);
    await web.screenshot({ path: join(shots, 'install-linux.png') });
    await web.keyboard.press('Escape');
    await help.waitFor({ state: 'visible' });
  }
  const shortcut = await box.getByRole('link', { name: 'Abrir no aplicativo' }).getAttribute('href');
  await web.screenshot({ path: join(shots, 'aviso.png') });
  await box.getByRole('button', { name: 'Fechar' }).click();
  await box.waitFor({ state: 'detached' });
  step('o navegador não transmite e explica por quê');

  const dora = await openApp('dora', { server, args: [shortcut.replace(/nome=[^&]*/, 'nome=Dora')] });
  await dora.getByLabel('Senha da sala').fill('gato');
  await button(dora, 'Entrar').click();
  await playing(dora, 2);
  await button(dora, 'Sair da sala').click();
  await answer(dora, 'Sair');
  step('o atalho do navegador abre o aplicativo na mesma sala');

  if (own) {
    await own.kill();
    const before = await web.evaluate(() => document.querySelector('.quadro.tela video').currentTime);
    await web.waitForTimeout(3000);
    assert.ok((await web.evaluate(() => document.querySelector('.quadro.tela video').currentTime)) > before + 2, 'o vídeo parou com o servidor');
    await own.start();
    const t0 = Date.now();
    const caio = await openBrowser('caio');
    await caio.goto(room);
    await caio.getByLabel('Seu nome').fill('Caio');
    // The room comes back with whoever was already in it.
    for (let ok = false; !ok && Date.now() - t0 < 15_000; ) {
      await caio.getByLabel('Senha da sala').fill('gato', { timeout: 1000 }).catch(() => {});
      await button(caio, 'Entrar').click({ timeout: 1000 }).catch(() => {});
      ok = await caio.getByText('Caio (você)').waitFor({ timeout: 1500 }).then(() => true, () => false);
      if (!ok) await caio.reload(), await caio.getByLabel('Seu nome').fill('Caio');
    }
    await playing(caio, 2);
    await ana.getByText('Ana (2)', { exact: true }).first().waitFor();
    step(`o servidor caiu e voltou: os vídeos não pararam, e gente nova entrou na mesma sala (${Date.now() - t0} ms)`);
  }

  await button(jonas, 'Sair da sala').click();
  await answer(jonas, 'Cancelar');
  await button(jonas, 'Sair da sala').click();
  await answer(jonas, 'Sair');
  await web.waitForFunction(() => document.querySelectorAll('.quadro.tela').length === 1);
  await button(ana, 'Parar transmissão').click();
  await answer(ana, 'Parar');
  await web.getByText('Nenhuma transmissão no momento').waitFor();
  step('sair e parar perguntam antes, e limpam os quadros de todos');
}, ...(own ? [own] : []));
