// On a computer of someone who develops this, everything the tests write stays inside the project, in .tmp/. Import it
// before anything that asks for the temporary folder.
import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// The tests look for the Portuguese texts, on any computer. tests/language.mjs looks at the others.
process.env.GHOSTSEAT_TEST_LANG ??= 'pt-BR';

if (!process.env.CI) {
  const dir = fileURLToPath(new URL('../.tmp', import.meta.url));
  mkdirSync(dir, { recursive: true });
  // What earlier runs left there: some were stopped halfway, and Electron writes to its folder after it is gone.
  for (const name of readdirSync(dir)) {
    const old = join(dir, name);
    try {
      if (name.startsWith('ghostseat-') && Date.now() - statSync(old).mtimeMs > 3600_000) rmSync(old, { recursive: true, force: true });
    } catch {
      // Another test is using it.
    }
  }
  process.env.TMPDIR = process.env.TEMP = process.env.TMP = dir;
}
