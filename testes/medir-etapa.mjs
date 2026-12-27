// Mede o aplicativo empacotado em cada situação, sem janela e sem som.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright-core';
import { measure } from '../scripts/medir.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'ghostseat-medir-'));
const child = spawn(process.execPath, [join(root, 'server/index.mjs')], { env: { ...process.env, PORT: '7812', GHOSTSEAT_DADOS: tmp }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((r) => child.stdout.once('data', r));
const apps = [];
const open = async (name) => {
  const a = await _electron.launch({ executablePath: process.env.APLICATIVO ?? join(root, 'app/dist/linux-unpacked/ghostseat'), args: ['--ozone-platform=headless', '--mute-audio', '--no-sandbox'], env: { ...process.env, GHOSTSEAT_SERVIDOR: 'http://localhost:7812', GHOSTSEAT_PERFIL: join(tmp, name), GHOSTSEAT_IMAGEM_DE_TESTE: 'smpte' } });
  apps.push(a);
  const page = await a.firstWindow();
  await a.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 760));
  await page.getByLabel('Seu nome').fill(name);
  return { page, pid: a.process().pid };
};
const button = (page, name) => page.getByRole('button', { name, exact: true });
const join2 = async (p, link) => {
  await button(p.page, 'Entrar numa sala').click();
  await p.page.getByLabel('Link da sala').fill(link);
  await button(p.page, 'Entrar numa sala').click();
  await button(p.page, 'Copiar link').waitFor();
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const share = async (p, quality) => {
  await button(p.page, 'Transmitir').click();
  const box = p.page.getByRole('dialog');
  await box.getByText('Tela inteira', { exact: true }).click();
  await box.getByText(quality, { exact: true }).click();
  await box.getByRole('button', { name: 'Transmitir' }).click();
  await button(p.page, 'Parar de transmitir').waitFor();
};
const stop = async (p) => {
  await button(p.page, 'Parar de transmitir').click();
  await p.page.getByRole('dialog').getByRole('button', { name: 'Parar' }).click();
  await button(p.page, 'Transmitir').waitFor();
};
const playing = (p, n) => p.page.waitForFunction((w) => [...document.querySelectorAll('.quadro video')].filter((v) => v.currentTime > 1).length >= w, n);
const rows = {};
try {
  const a = await open('A');
  await button(a.page, 'Criar sala').click();
  await button(a.page, 'Copiar link').waitFor();
  const link = await button(a.page, 'Copiar link').getAttribute('data-link');
  await new Promise((r) => setTimeout(r, 4000));
  rows['Parado na sala'] = await measure(a.pid);
  const b = await open('B');
  const c = await open('C');
  await join2(b, link);
  await join2(c, link);
  // Só importa o gasto de A. Uma imagem com movimento, codificada de verdade.
  await share(b, '720p');
  await playing(a, 1);
  rows['Assistindo 1 em 720p60'] = await measure(a.pid);
  await share(c, '720p');
  await playing(a, 2);
  rows['Assistindo 2 em 720p60'] = await measure(a.pid);
  await share(a, '720p');
  await playing(b, 2);
  await a.page.getByRole('button', { name: 'Esconder a prévia' }).click();
  await wait(3000);
  rows['Assistindo 2 e transmitindo 720p60 para 2, sem prévia'] = await measure(a.pid);
  await a.page.getByRole('button', { name: 'Mostrar a prévia' }).click();
  await wait(3000);
  rows['O mesmo, com prévia'] = await measure(a.pid);
  for (const p of [b, c]) await stop(p);
  await wait(3000);
  await a.page.getByRole('button', { name: 'Esconder a prévia' }).click();
  await wait(2000);
  rows['Só transmitindo 720p60 para 2, sem prévia'] = await measure(a.pid);
  await stop(a);
  await share(a, '1080p');
  await playing(b, 1);
  await wait(3000);
  rows['Só transmitindo 1080p60 para 2, sem prévia'] = await measure(a.pid);
  await stop(a);
  await wait(6000);
  rows['Parado na sala, depois de tudo'] = await measure(a.pid);
  console.table(rows);
} finally {
  for (const a of apps) await a.evaluate(({ app }) => app.exit(0)).catch(() => {});
  child.kill();
  rmSync(tmp, { recursive: true, force: true });
}
