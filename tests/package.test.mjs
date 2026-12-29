// A file that is not in the list of the installer only fails after it is built, when the app does not open.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('everything the app imports goes into the installer', () => {
  const packed = new Set([...read('app/electron-builder.config.mjs').matchAll(/'([\w-]+\.[cm]js)'/g)].map((m) => m[1]));
  const seen = new Set();
  const follow = (f) => {
    if (seen.has(f)) return;
    seen.add(f);
    assert.ok(packed.has(f), `${f} is not in app/electron-builder.config.mjs`);
    for (const [, next] of read(`app/${f}`).matchAll(/from '\.\/([\w-]+\.mjs)'/g)) follow(next);
  };
  follow('main.mjs');
  assert.ok(seen.size > 5);
});
