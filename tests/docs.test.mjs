// The guides: every link leads somewhere, and both languages have the same parts.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const guides = readdirSync(join(root, 'docs/pt-BR')).filter((f) => f.endsWith('.md'));
const pages = ['README.md', 'README.pt-BR.md', ...guides.flatMap((f) => [`docs/${f}`, `docs/pt-BR/${f}`])];
const read = (f) => readFileSync(f, 'utf8');
const headings = (text) => text.replace(/^```[\s\S]*?^```/gm, '').match(/^#+ .+$/gm) ?? [];
/** The name GitHub gives to a heading in a link. */
const anchor = (heading) => heading.replace(/^#+ /, '').toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replace(/ /g, '-');

test('every link of the guides leads somewhere', () => {
  for (const page of pages) {
    const file = join(root, page);
    for (const [, link] of read(file).matchAll(/(?:\]\(|href=")(?!https?:)([^)"]+)[)"]/g)) {
      const [path, part] = link.split('#');
      const to = path ? resolve(dirname(file), path) : file;
      assert.ok(existsSync(to), `${page}: ${link}`);
      if (part) assert.ok(headings(read(to)).map(anchor).includes(part), `${page}: no part called ${link}`);
    }
  }
});

test('both languages have the same parts', () => {
  const shape = (f) => headings(read(join(root, f))).map((t) => t.match(/^#+/)[0].length);
  assert.deepEqual(shape('README.pt-BR.md'), shape('README.md'));
  for (const f of guides.filter((g) => g !== 'architecture.md')) assert.deepEqual(shape(`docs/pt-BR/${f}`), shape(`docs/${f}`), f);
});
