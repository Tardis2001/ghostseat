// Digita e cola de verdade, tecla por tecla, nos campos do aplicativo. Preencher por programa
// (o "fill" dos outros testes) não passa pelo teclado e já escondeu um erro.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright-core';

const root = fileURLToPath(new URL('..', import.meta.url));
const packed = process.env.APLICATIVO;
const linux = process.platform === 'linux' ? ['--ozone-platform=headless', '--no-sandbox'] : [];
const a = await _electron.launch({
  executablePath: packed ?? createRequire(join(root, 'app/package.json'))('electron'),
  args: [...(packed ? [] : [join(root, 'app')]), '--mute-audio', ...linux],
  env: { ...process.env, GHOSTSEAT_SERVIDOR: 'http://localhost:1', GHOSTSEAT_PERFIL: mkdtempSync(join(tmpdir(), 'ghostseat-')) },
});
try {
  const page = await a.firstWindow();
  const name = page.getByLabel('Seu nome');
  await name.click();
  await page.keyboard.type('João Ção');
  assert.equal(await name.inputValue(), 'João Ção');

  await page.getByRole('button', { name: 'Entrar em uma sala' }).click();
  const link = page.getByLabel('Código ou link da sala');
  await link.click();
  await page.keyboard.type('abc 123');
  assert.equal(await link.inputValue(), 'abc 123', 'não deu para digitar o link');

  const url = 'https://exemplo.com/s/abcd-efgh-jkmn';
  await a.evaluate(({ clipboard }, text) => clipboard.writeText(text), url);
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('ControlOrMeta+V');
  assert.equal(await link.inputValue(), url, 'não deu para colar o link');

  await page.getByRole('button', { name: 'Adicionar senha' }).click();
  await page.keyboard.type('gato 9');
  assert.equal(await page.getByLabel(/Senha da sala/).inputValue(), 'gato 9');
  console.log('✓ dá para digitar e colar em todos os campos');
} catch (e) {
  console.error('Falhou:', e.message);
  process.exitCode = 1;
} finally {
  await a.close();
}
