// On a computer of someone who develops this, everything the tests write stays inside the project, in .tmp/. Import it
// before anything that asks for the temporary folder.
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

if (!process.env.CI) {
  const dir = fileURLToPath(new URL('../.tmp', import.meta.url));
  mkdirSync(dir, { recursive: true });
  process.env.TMPDIR = process.env.TEMP = process.env.TMP = dir;
}
