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
  const a = await _electron.launch({ executablePath: electronPath, args: [...(packed ? [] : [join(root, 'app')]), ...quiet, ...extra], env: { ...process.env, GHOSTSEAT_SERVIDOR: server, GHOSTSEAT_PERFIL: join(tmp, name) } });
  closers.push(() => a.close());
  const page = await a.firstWindow();
  page.on('pageerror', (e) => console.log(`[${name}] erro: ${e.message}`));
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && console.log(`[${name}] ${m.text()}`));
  return page;
}
const playing = (page, n = 1) => page.waitForFunction((want) => [...document.querySelectorAll('.quadro video')].filter((v) => v.videoWidth > 0 && v.currentTime > 0.5).length >= want, n, { timeout: 20_000 });
const button = (page, name) => page.getByRole('button', { name, exact: true });

try {
  const ana = await openApp('ana');
  await ana.getByLabel('Seu nome').fill('Ana');
  await button(ana, 'Criar com senha').click();
  await ana.getByLabel(/Senha da sala/).fill('gato');
  await button(ana, 'Criar sala').click();
  await button(ana, 'Copiar link').waitFor();
  const room = await button(ana, 'Copiar link').getAttribute('title');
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

  await button(ana, 'Transmitir').click();
  await Promise.all([playing(jonas), playing(web)]);
  await ana.getByText('2 pessoas assistindo').waitFor();
  step('Ana transmite, e os dois assistem');

  await button(jonas, 'Transmitir').click();
  await Promise.all([playing(ana), playing(web, 2)]);
  step('dois transmitem ao mesmo tempo e se assistem');
  await web.waitForTimeout(3500);
  for (const [n, p] of Object.entries({ ana, jonas, web })) console.log(`  ${n}:`, (await p.locator('.quadro .detalhe').allTextContents()).join(' | '));
  await web.screenshot({ path: join(shots, 'navegador.png') });
  await ana.screenshot({ path: join(shots, 'aplicativo.png') });

  await button(web, 'Transmitir').click();
  const box = web.getByRole('dialog');
  await box.getByText('Para transmitir, use o aplicativo').waitFor();
  assert.match(await box.getByRole('link', { name: 'Baixar o aplicativo' }).getAttribute('href'), /releases\/latest\/download\/Ghostseat-/);
  const shortcut = await box.getByRole('link', { name: 'Abrir no aplicativo' }).getAttribute('href');
  await web.screenshot({ path: join(shots, 'aviso.png') });
  await box.getByRole('button', { name: 'Fechar' }).click();
  step('o navegador não transmite e explica por quê');

  const dora = await openApp('dora', shortcut.replace(/nome=[^&]*/, 'nome=Dora'));
  await dora.getByLabel('Senha da sala').fill('gato');
  await button(dora, 'Entrar').click();
  await playing(dora, 2);
  await button(dora, 'Sair').click();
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
    await ana.getByText('Ana (2)', { exact: true }).waitFor();
    step(`o servidor caiu e voltou: os vídeos não pararam, e gente nova entrou na mesma sala (${Date.now() - t0} ms)`);
  }

  await button(jonas, 'Sair').click();
  await web.waitForFunction(() => document.querySelectorAll('.quadro').length === 1);
  await button(ana, 'Parar').click();
  await web.getByText('Ninguém está transmitindo').waitFor();
  step('sair e parar limpam os quadros de todos');
  console.log('\nTudo certo.');
} catch (e) {
  console.error('\nFalhou:', e.message);
  process.exitCode = 1;
} finally {
  for (const c of closers.reverse()) await c().catch(() => {});
  child?.kill();
  rmSync(tmp, { recursive: true, force: true });
}
