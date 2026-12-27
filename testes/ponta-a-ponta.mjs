// Teste de ponta a ponta, sem abrir janela nem fazer som: dois aplicativos e um navegador na
// mesma sala, com o motor de verdade. Uso: node testes/ponta-a-ponta.mjs [endereço do servidor]
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron, chromium } from 'playwright-core';

const root = fileURLToPath(new URL('..', import.meta.url));
// APLICATIVO=caminho testa o aplicativo já empacotado.
const packed = process.env.APLICATIVO;
const electronPath = packed ?? createRequire(join(root, 'app/package.json'))('electron');
const shots = join(root, 'testes/registros');
mkdirSync(shots, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'ghostseat-teste-'));
const quiet = ['--mute-audio', ...(process.platform === 'linux' ? ['--ozone-platform=headless', '--no-sandbox'] : [])];

let server = process.argv[2];
let child;
async function startServer() {
  child = spawn(process.execPath, [join(root, 'server/index.mjs')], { env: { ...process.env, PORT: '7811', GHOSTSEAT_DADOS: join(tmp, 'dados') }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((r) => child.stdout.once('data', r));
}
if (!server) {
  server = 'http://localhost:7811';
  await startServer();
}

const step = (s) => console.log(`✓ ${s}`);
const closers = [];
async function openApp(name, ...extra) {
  const a = await _electron.launch({ executablePath: electronPath, args: [...(packed ? [] : [join(root, 'app')]), ...quiet, ...extra], env: { ...process.env, GHOSTSEAT_SERVIDOR: server, GHOSTSEAT_PERFIL: join(tmp, name), GHOSTSEAT_IMAGEM_DE_TESTE: 'smpte' } });
  // Fecha direto: transmitindo, o aplicativo perguntaria antes.
  closers.push(() => a.evaluate(({ app }) => app.exit(0)).catch(() => {}));
  const page = await a.firstWindow();
  page.on('pageerror', (e) => console.log(`[${name}] erro: ${e.message}`));
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && console.log(`[${name}] ${m.text()}`));
  return page;
}
const playing = (page, n = 1) => page.waitForFunction((want) => [...document.querySelectorAll('.quadro video')].filter((v) => v.videoWidth > 0 && v.currentTime > 0.5 && getComputedStyle(v).opacity > 0.9).length >= want, n, { timeout: 20_000 });
/** Transmite do jeito que uma pessoa faz: no Linux escolhe na janela, no Windows manda o vídeo de teste. */
async function share(page, { source = 'Tela inteira', quality = '720p' } = {}) {
  await button(page, 'Transmitir').click();
  const box = page.getByRole('dialog');
  if (process.platform === 'linux') {
    await box.getByText(source, { exact: true }).click();
    await box.getByText(quality, { exact: true }).click();
    await box.getByRole('button', { name: 'Transmitir' }).click();
  } else {
    await box.getByRole('button', { name: 'Mandar o vídeo de teste' }).click();
  }
  await button(page, 'Parar de transmitir').waitFor({ timeout: 20_000 });
}
/** Confirma na pergunta que aparece antes de algo sem volta. */
const answer = (page, yes) => page.getByRole('dialog').getByRole('button', { name: yes, exact: true }).click();
const button = (page, name) => page.getByRole('button', { name, exact: true });

try {
  const ana = await openApp('ana');
  await ana.getByLabel('Seu nome').fill('Ana');
  await button(ana, 'Criar com senha').click();
  await ana.getByLabel(/Senha da sala/).fill('gato');
  await button(ana, 'Criar sala').click();
  await button(ana, 'Copiar link').waitFor();
  const room = await button(ana, 'Copiar link').getAttribute('data-link');
  await button(ana, 'Copiar link').click();
  await ana.getByText('Link copiado').waitFor();
  step('Ana criou a sala com senha');

  const jonas = await openApp('jonas');
  await jonas.getByLabel('Seu nome').fill('Ana');
  await button(jonas, 'Entrar numa sala').click();
  assert.match(room, /\/s\/[a-z2-9-]{14}$/);
  // Pelo teclado, como uma pessoa faz.
  await jonas.keyboard.type(room);
  await jonas.keyboard.press('Enter');
  await jonas.getByLabel('Senha da sala').click();
  await jonas.keyboard.type('gato');
  await jonas.keyboard.press('Enter');
  await jonas.getByText('Ana (2) (você)').waitFor();
  step('outra pessoa com o mesmo nome entrou pelo link e com a senha');

  const browser = await chromium.launch({ executablePath: process.env.NAVEGADOR ?? '/usr/bin/brave-browser', headless: true, args: ['--mute-audio'] });
  closers.push(() => browser.close());
  const web = await (await browser.newContext()).newPage();
  web.on('pageerror', (e) => console.log(`[web] erro: ${e.message}`));
  await web.goto(room);
  await web.getByLabel('Seu nome').fill('Bia');
  await web.getByLabel('Senha da sala').fill('gato');
  await button(web, 'Entrar').click();
  await web.getByText('Bia (você)').waitFor();
  step('Bia entrou pelo navegador');

  await share(ana);
  await Promise.all([playing(jonas), playing(web)]);
  await ana.getByText('2 assistindo').waitFor();
  assert.equal(await web.locator('.quadro.foco.tela').count(), 1, 'uma transmissão só já deveria abrir grande');
  await web.screenshot({ path: join(shots, 'navegador-1.png') });
  if (process.platform === 'linux') {
    // As barras de teste têm as sete cores. Uma troca de canais já passou despercebida uma vez.
    const seen = await web.evaluate(() => {
      const v = document.querySelector('.quadro video');
      const c = new OffscreenCanvas(v.videoWidth, v.videoHeight).getContext('2d');
      c.drawImage(v, 0, 0);
      const names = new Set();
      for (let x = 8; x < v.videoWidth; x += 16) names.add([...c.getImageData(x, 100, 1, 1).data].slice(0, 3).map((n) => (n > 200 ? 'F' : n < 55 ? '0' : '?')).join(''));
      return [...names].filter((n) => !n.includes('?')).sort().join(' ');
    });
    assert.equal(seen, '00F 0F0 0FF F00 F0F FF0 FFF', `cores: ${seen}`);
    step('as cores chegam certas');
    await ana.waitForFunction(() => document.querySelector('.quadro.minha.vivo video')?.videoWidth > 0);
    await ana.getByText('2 assistindo').waitFor();
    await ana.screenshot({ path: join(shots, 'previa.png') });
    step('quem transmite vê a prévia, e ela não conta como pessoa');
  }
  step('Ana transmite, e os dois assistem');

  await share(jonas, { quality: '1080p' });
  await Promise.all([playing(ana), playing(web, 2)]);
  step('dois transmitem ao mesmo tempo e se assistem');
  await web.waitForTimeout(3500);
  for (const [n, p] of Object.entries({ ana, jonas, web })) console.log(`  ${n}:`, await p.evaluate(() => [...document.querySelectorAll('.quadro video')].map((v) => `${v.videoWidth}x${v.videoHeight}`).join(' ')));
  await web.screenshot({ path: join(shots, 'navegador-2.png') });
  await ana.screenshot({ path: join(shots, 'aplicativo.png') });

  // Clicar em quem só assiste também amplia, e as transmissões viram miniaturas.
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
  await button(web, 'Esconder participantes').click();
  await web.waitForTimeout(400);
  assert.ok((await boxOf(web.locator('.quadro.tela.foco'))).height > big.height);
  await button(web, 'Ver todos').click();
  await playing(web, 2);
  step('clicar num quadro amplia, e dá para esconder os participantes');

  await button(web, 'Transmitir').click();
  const box = web.getByRole('dialog');
  await box.getByText('Para transmitir, use o aplicativo').waitFor();
  assert.match(await box.getByRole('link', { name: 'Baixar o aplicativo' }).getAttribute('href'), /releases\/latest\/download\/Ghostseat-/);
  const shortcut = await box.getByRole('link', { name: 'Abrir no aplicativo' }).getAttribute('href');
  await web.screenshot({ path: join(shots, 'aviso.png') });
  await box.getByRole('button', { name: 'Fechar' }).click();
  await box.waitFor({ state: 'detached' });
  step('o navegador não transmite e explica por quê');

  const dora = await openApp('dora', shortcut.replace(/nome=[^&]*/, 'nome=Dora'));
  await dora.getByLabel('Senha da sala').fill('gato');
  await button(dora, 'Entrar').click();
  await playing(dora, 2);
  await button(dora, 'Sair').click();
  await answer(dora, 'Sair');
  step('o atalho do navegador abre o aplicativo na mesma sala');

  if (child) {
    child.kill('SIGKILL');
    await new Promise((r) => child.once('exit', r));
    const before = await web.evaluate(() => document.querySelector('.quadro video').currentTime);
    await web.waitForTimeout(3000);
    assert.ok((await web.evaluate(() => document.querySelector('.quadro video').currentTime)) > before + 2, 'o vídeo parou com o servidor');
    await startServer();
    const t0 = Date.now();
    const caio = await (await browser.newContext()).newPage();
    await caio.goto(room);
    await caio.getByLabel('Seu nome').fill('Caio');
    // A sala volta com quem já estava nela.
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

  await button(jonas, 'Sair').click();
  await answer(jonas, 'Cancelar');
  await button(jonas, 'Sair').click();
  await answer(jonas, 'Sair');
  await web.waitForFunction(() => document.querySelectorAll('.quadro.tela').length === 1);
  await button(ana, 'Parar de transmitir').click();
  await answer(ana, 'Parar');
  await web.getByText('Ninguém está transmitindo').waitFor();
  step('sair e parar perguntam antes, e limpam os quadros de todos');
  console.log('\nTudo certo.');
} catch (e) {
  console.error('\nFalhou:', e.message);
  process.exitCode = 1;
} finally {
  for (const c of closers.reverse()) await c().catch(() => {});
  child?.kill();
  try {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch {
    // No Windows, um processo que ainda está fechando segura a pasta. Ela é temporária.
  }
}
