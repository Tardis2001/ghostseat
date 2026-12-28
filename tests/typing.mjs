// Really types and pastes, key by key, in the app's fields. Filling in by program (the "fill" of the other tests) does
// not go through the keyboard, and once hid a bug.
import './tmp.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright-core';

const root = fileURLToPath(new URL('..', import.meta.url));
const packed = process.env.TEST_APP;
const linux = process.platform === 'linux' ? ['--ozone-platform=headless', '--no-sandbox'] : [];
const a = await _electron.launch({
  executablePath: packed ?? createRequire(join(root, 'app/package.json'))('electron'),
  args: [...(packed ? [] : [join(root, 'app')]), '--mute-audio', ...linux],
  env: { ...process.env, GHOSTSEAT_SERVER: 'http://localhost:1', GHOSTSEAT_PROFILE: mkdtempSync(join(tmpdir(), 'ghostseat-')) },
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
  assert.equal(await link.inputValue(), 'abc 123', 'could not type the link');

  const url = 'https://exemplo.com/s/abcd-efgh-jkmn';
  await a.evaluate(({ clipboard }, text) => clipboard.writeText(text), url);
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('ControlOrMeta+V');
  assert.equal(await link.inputValue(), url, 'could not paste the link');

  await page.getByRole('button', { name: 'Adicionar senha' }).click();
  await page.keyboard.type('gato 9');
  assert.equal(await page.getByLabel(/Senha da sala/).inputValue(), 'gato 9');
  console.log('✓ typing and pasting work in every field');
} catch (e) {
  console.error('Falhou:', e.message);
  process.exitCode = 1;
} finally {
  await a.close();
}
