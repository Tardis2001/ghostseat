// Both languages have every text.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { EN } from '../web/js/en.mjs';
import { fitting } from '../web/js/i18n.mjs';
import { texts } from './texts.mjs';

const all = texts(fileURLToPath(new URL('..', import.meta.url)));
const used = new Set(all.filter((t) => t.marked).map((t) => t.key));
const values = (s) => [...s.matchAll(/\{\d\}/g)].map(String).sort();

test('every text has an English version, with the same values', () => {
  assert.ok(used.size > 400);
  for (const key of used) {
    assert.ok(EN[key], `no English for: ${key}`);
    assert.deepEqual([...new Set(values(EN[key]))], [...new Set(values(key))], key);
    assert.equal(/\s$/.test(EN[key]), /\s$/.test(key), `the space at the end of: ${key}`);
  }
  assert.deepEqual(Object.keys(EN).filter((k) => !used.has(k)), [], 'texts nobody uses anymore');
});

test('no Portuguese text is left out of the translation', () => {
  // Words of settings and links of older versions, and the names of the languages.
  const fine = /^(?:Português|Tela|sobre-o-som|transmitir-som|fonte|janelinha-sala|grande|nada|nome|amora .*)$|github\.com/; // english-ok
  const left = all.filter((t) => !t.marked && !fine.test(t.text) && /[ãõçáéíóúâêô]|\b(?:de|da|do|com|para|uma?|não|pessoas?|sala|abertas?|Sair|Cancelar|Fechar)\b/.test(t.text.replace(/\$\{[^}]*\}/g, '')));
  assert.deepEqual(left.map((t) => `${t.file}:${t.line} ${t.text}`), []);
});

test('Portuguese for whoever uses it, and English for everybody else', () => {
  assert.deepEqual(['pt-BR', 'pt', 'PT-pt', 'en-US', 'es-AR', 'ptx', '', undefined].map(fitting), ['pt', 'pt', 'pt', 'en', 'en', 'en', 'en', 'en']);
});
