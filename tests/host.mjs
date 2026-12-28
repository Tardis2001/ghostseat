// The server app: opens and is already serving, the panel without a login, another port, a temporary address made by a
// stand-in for cloudflared, and the client using it. Usage: node tests/host.mjs
import './tmp.mjs';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { answer, button, createRoom, openApp, openBrowser, openHost, run, shots, step } from './support.mjs';

const dir = mkdtempSync(join(tmpdir(), 'ghostseat-host-'));
// It prints what cloudflared prints, and its address is this same computer.
const fake = join(dir, process.platform === 'win32' ? 'tunnel.cmd' : 'tunnel');
const lines = ['INF |  https://made-up-words.trycloudflare.com  |', 'INF Registered tunnel connection connIndex=0'];
writeFileSync(fake, process.platform === 'win32'
  ? `@echo off\r\n${lines.map((l) => `echo ${l.replaceAll('|', '^|')} 1>&2`).join('\r\n')}\r\nping -n 600 127.0.0.1 > nul\r\n`
  : `#!/bin/sh\n${lines.map((l) => `echo '${l}' >&2`).join('\n')}\nexec sleep 600\n`);
chmodSync(fake, 0o755);
const busy = createServer().listen(7800);

await run(async () => {
  const host = await openHost({ dir: join(dir, 'profile'), env: { GHOSTSEAT_TEST_TUNNEL: fake } });
  await host.getByRole('heading', { name: 'Ghostseat Server' }).waitFor();
  await host.getByText('A porta 7800 está em uso por outro programa. Usando a 7801.').waitFor();
  await host.waitForTimeout(400);
  await host.screenshot({ path: join(shots, 'host.png') });
  assert.equal(await host.getByLabel('Senha').count(), 0);
  step('opens already serving, without a login, and steps aside when the port is taken');

  await host.locator('.row', { hasText: 'Porta' }).getByRole('button', { name: 'Alterar' }).click();
  const box = host.getByRole('dialog');
  await box.getByLabel('Porta').fill('80');
  await button(box, 'Salvar').click();
  await box.getByText('entre 1024 e 65535').waitFor();
  await box.getByLabel('Porta').fill('7851');
  await button(box, 'Salvar').click();
  await host.getByText('http://localhost:7851').waitFor();
  assert.equal(new URL(host.url()).port, '7851');
  await button(host, 'Adicionar grupo').click();
  await box.getByLabel('Nome').fill('Vizinhos');
  await button(box, 'Adicionar').click();
  await host.getByRole('heading', { name: 'Vizinhos' }).waitFor();
  step('changes the port, and the panel works on the new one');

  // The copy of the groups, in the window: a password for the file, and the same one to restore it.
  await button(host, 'Baixar cópia').click();
  for (const f of ['Senha para proteger a cópia', 'Confirmar senha']) await box.getByLabel(f).fill('only for the file');
  const saved = join(dir, 'copy.json');
  await host.saveDownloads(saved);
  await button(box, 'Baixar').click();
  await host.getByText('Cópia baixada').waitFor();
  for (let i = 0; i < 40 && !existsSync(saved); i++) await host.waitForTimeout(100);
  await host.waitForTimeout(400);
  await button(host, 'Restaurar').click();
  await box.getByLabel('Arquivo da cópia').setInputFiles(saved);
  await box.getByLabel('Senha da cópia').fill('another one');
  await button(box, 'Continuar').click();
  await box.getByText('Senha da cópia incorreta').waitFor();
  await box.getByLabel('Senha da cópia').fill('only for the file');
  await button(box, 'Continuar').click();
  await answer(host, 'Substituir');
  await host.getByText('Grupos restaurados').waitFor();
  assert.equal(await host.getByRole('heading', { name: 'Vizinhos' }).count(), 1);
  step('a copy of the groups, out and back');

  // "Only this computer" is only this one: from the network, the port does not answer.
  const lan = Object.values(networkInterfaces()).flat().find((i) => i.family === 'IPv4' && !i.internal)?.address;
  const answers = () => fetch(`http://${lan}:7851/api/health`, { signal: AbortSignal.timeout(3000) }).then((r) => r.ok, () => false);
  if (lan) assert.equal(await answers(), false, 'another computer reached the server');

  const ana = await openApp('ana', { server: 'http://localhost:7851' });
  await createRoom(ana, 'Ana');
  await host.waitForFunction(() => document.querySelector('.numbers strong').textContent === '1', null, { timeout: 8000 });
  step('a client creates a room on it');

  // Another client came set to a server that is not there, and changes to this one.
  const bia = await openApp('bia', { server: 'http://localhost:1' });
  await bia.getByText('Servidor: localhost:1').waitFor();
  await button(bia, 'Alterar servidor').click();
  await bia.getByRole('dialog').getByRole('heading', { name: 'Alterar servidor' }).waitFor();
  await bia.keyboard.press('Escape');
  await bia.waitForTimeout(400);
  await button(bia, 'Configurações').click();
  await bia.getByRole('dialog').locator('.row', { hasText: 'Servidor' }).getByRole('button', { name: 'Alterar' }).click();
  const ask = bia.getByRole('dialog').filter({ hasText: 'Alterar servidor' });
  await ask.getByLabel('Endereço').fill('http://example.com');
  await button(ask, 'Usar servidor').click();
  await ask.getByText('Endereço inválido').waitFor();
  await ask.getByLabel('Endereço').fill('http://localhost:2');
  await button(ask, 'Usar servidor').click();
  await ask.getByText('Nenhum servidor do Ghostseat').waitFor();
  await ask.getByLabel('Endereço').fill('http://localhost:7851/admin');
  await button(ask, 'Usar servidor').click();
  await bia.waitForFunction(() => localStorage.getItem('ghostseat.server') === '"http://localhost:7851"');
  assert.match(await createRoom(bia, 'Bia'), /^http:\/\/localhost:7851\//);
  step('the client changes to this server, on the first screen or in the settings');

  const web = await openBrowser('web');
  await web.goto('http://localhost:7851/admin');
  await web.getByText('ainda não tem senha').waitFor();
  await button(host, 'Senha do painel').click();
  for (const f of ['Nova senha', 'Confirmar senha']) await box.getByLabel(f).fill('a good password');
  await button(box, 'Criar senha').click();
  await host.getByText('Senha criada').waitFor();
  await web.getByLabel('Senha').fill('a good password');
  await button(web, 'Entrar').click();
  await web.getByRole('heading', { name: 'Vizinhos' }).waitFor();
  assert.equal(await web.getByText('Acesso pela internet').count(), 0, 'the address and the port are only changed at the computer');
  step('from elsewhere the panel asks for the password chosen in the window');

  if (process.platform !== 'win32') { // A script cannot stand in for a program there.
    await host.getByText('Endereço temporário').click();
    await host.getByText('https://made-up-words.trycloudflare.com').waitFor({ timeout: 10_000 });
    await host.getByText('Endereço criado').waitFor();
    await button(host, 'Testar').click();
    await host.locator('.held.bad').waitFor({ timeout: 15_000 });
    await host.waitForTimeout(300);
    await host.screenshot({ path: join(shots, 'host-tunnel.png') });
    await host.getByText('Desativado').click();
    await host.getByText('http://localhost:7851').waitFor();
    step('a temporary address on and off, and a test that notices it does not get here');
  }
  await host.getByText('Domínio próprio', { exact: true }).click();
  await box.getByLabel('Endereço').fill('http://example.com');
  await button(box, 'Salvar').click();
  await box.getByText('Endereço inválido').waitFor();
  await box.getByLabel('Endereço').fill('https://ghostseat.invalid');
  await button(box, 'Salvar').click();
  await host.getByText('https://ghostseat.invalid').waitFor();
  if (lan) assert.equal(await answers(), true, 'a proxy on another computer does not reach the server');
  await host.getByText('Desativado').click();
  await host.getByText('http://localhost:7851').waitFor();
  if (lan) assert.equal(await answers(), false);
  step('other computers only reach the port with an address of the owner');

  assert.equal(await host.hide(), false, 'closing the window only hides it');
  assert.equal((await fetch('http://localhost:7851/api/health')).status, 200);
  step('closing the window leaves the server running');
});
busy.close();
process.exit(process.exitCode);
