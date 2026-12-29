import './tmp.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Logbook, sessions, trim } from '../app/logbook.mjs';

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ghostseat-log-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'data', 'ghostseat.log');
}

test('each time the app opens adds a session to the same file', (t) => {
  const file = folder(t);
  for (const n of [1, 2, 3]) {
    const book = new Logbook(file, `app 1.0.${n}, linux`);
    assert.equal(book.broken, '');
    book.add(`line of ${n}`);
    book.add('two\nlines');
    book.close();
    book.add('after closing');
    book.flush();
  }
  const text = readFileSync(file, 'utf8');
  assert.equal(sessions(text).length, 3);
  assert.match(sessions(text)[1], /^=== Opened .*app 1\.0\.2, linux\nline of 2\ntwo lines\n=== Closed /);
  assert.doesNotMatch(text, /after closing/);
});

test('a session that did not end is shown the next time, only once', (t) => {
  const file = folder(t);
  const dead = new Logbook(file, 'app 1.0.0, win32');
  dead.add('share: live');
  dead.flush();
  const next = new Logbook(file, 'app 1.0.0, win32');
  assert.match(next.broken, /^=== Opened [^\n]*\nshare: live$/);
  assert.equal(sessions(next.text()).length, 2);
  next.close();
  assert.equal(new Logbook(file, 'app').broken, '');
});

test('past its size, the oldest sessions go', (t) => {
  const file = folder(t);
  for (let n = 0; n < 6; n++) {
    const book = new Logbook(file, `n${n}`);
    for (let i = 0; i < 3000; i++) book.add(`${n} ${'x'.repeat(200)}`);
    book.close();
  }
  assert.ok(statSync(file).size <= 2 * 1048576 + 200);
  const kept = sessions(readFileSync(file, 'utf8'));
  assert.ok(kept.length >= 1 && kept.length < 6);
  assert.match(kept.at(-1), /, n5\n/);
  // A single session that is too long keeps its end.
  const long = `=== Opened a\n${Array.from({ length: 100 }, (_, i) => `line ${i}`).join('\n')}\n`;
  const cut = trim(long, 300);
  assert.ok(Buffer.byteLength(cut) <= 340);
  assert.match(cut, /^=== Opened a\n\(the start[^\n]*\n/);
  assert.match(cut, /line 99\n$/);
});

test('a place where it cannot write does not stop the app', (t) => {
  const file = folder(t);
  writeFileSync(join(file, '..', '..', 'data'), 'a file, not a folder');
  const book = new Logbook(file, 'app');
  book.add('x');
  book.close();
  assert.equal(book.text(), '');
});
