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
  const a = await _electron.launch({ executablePath: join(root, 'app/dist/linux-unpacked/ghostseat'), args: ['--ozone-platform=headless', '--mute-audio', '--no-sandbox'], env: { ...process.env, GHOSTSEAT_SERVIDOR: 'http://localhost:7812', GHOSTSEAT_PERFIL: join(tmp, name) } });
  apps.push(a);
  const page = await a.firstWindow();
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
const playing = (p, n) => p.page.waitForFunction((w) => [...document.querySelectorAll('.quadro video')].filter((v) => v.currentTime > 1).length >= w, n);
const rows = {};
try {
  const a = await open('A');
  await button(a.page, 'Criar sala').click();
  await button(a.page, 'Copiar link').waitFor();
  const link = await button(a.page, 'Copiar link').getAttribute('title');
  await new Promise((r) => setTimeout(r, 4000));
  rows['Parado na sala'] = await measure(a.pid);
  const b = await open('B');
  const c = await open('C');
  await join2(b, link);
  await join2(c, link);
  await button(b.page, 'Transmitir').click();
  await playing(a, 1);
  rows['Assistindo 1'] = await measure(a.pid);
  await button(c.page, 'Transmitir').click();
  await playing(a, 2);
  rows['Assistindo 2'] = await measure(a.pid);
  await button(a.page, 'Transmitir').click();
  await playing(b, 2);
  rows['Assistindo 2 e enviando o vídeo de teste para 2'] = await measure(a.pid);
  console.table(rows);
} finally {
  for (const a of apps) await a.close().catch(() => {});
  child.kill();
  rmSync(tmp, { recursive: true, force: true });
}
