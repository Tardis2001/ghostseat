// Mostra como a página fica num celular. Uso: node testes/celular.mjs [endereço]
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron, chromium, devices } from 'playwright-core';

const root = fileURLToPath(new URL('..', import.meta.url));
const server = process.argv[2] ?? 'http://localhost:7800';
const a = await _electron.launch({ executablePath: createRequire(join(root, 'app/package.json'))('electron'), args: [join(root, 'app'), '--ozone-platform=headless', '--mute-audio', '--no-sandbox'], env: { ...process.env, GHOSTSEAT_SERVIDOR: server, GHOSTSEAT_PERFIL: mkdtempSync(join(tmpdir(), 'ghostseat-')) } });
const browser = await chromium.launch({ executablePath: process.env.NAVEGADOR ?? '/usr/bin/brave-browser', headless: true, args: ['--mute-audio'] });
try {
  const ana = await a.firstWindow();
  await ana.getByLabel('Seu nome').fill('Ana');
  await ana.getByRole('button', { name: 'Criar sala' }).click();
  const link = await ana.getByRole('button', { name: 'Copiar link' }).getAttribute('data-link');
  await ana.getByRole('button', { name: 'Transmitir' }).click();
  const phone = await (await browser.newContext({ ...devices['Pixel 7'] })).newPage();
  await phone.goto(link);
  await phone.getByLabel('Seu nome').fill('Bia');
  await phone.screenshot({ path: join(root, 'testes/registros/celular-1.png') });
  await phone.getByRole('button', { name: 'Entrar' }).click();
  await phone.waitForFunction(() => document.querySelector('.quadro video')?.currentTime > 2);
  await phone.screenshot({ path: join(root, 'testes/registros/celular-2.png') });
  await phone.getByRole('button', { name: 'Configurações' }).click();
  await phone.getByRole('dialog').getByRole('button', { name: 'Copiar log' }).click();
  await phone.waitForTimeout(5500);
  await phone.screenshot({ path: join(root, 'testes/registros/celular-3.png') });
  console.log(await phone.evaluate(() => document.querySelector('dialog textarea')?.value ?? document.querySelector('.faixa')?.textContent ?? 'nada'));
} finally {
  await browser.close();
  await a.close();
}
