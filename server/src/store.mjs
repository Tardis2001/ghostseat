// A small JSON file kept in the data folder, outside the program: it survives restarts and updates. Written to a
// temporary file first and then swapped, so a crash never leaves half a file.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export class Store {
  #file;

  constructor(file) {
    this.#file = file;
  }

  /** The saved object, or `fallback` when there is none. A damaged file stops the server: nobody loses data in silence. */
  read(fallback = null) {
    if (!existsSync(this.#file)) return fallback;
    return JSON.parse(readFileSync(this.#file, 'utf8'));
  }

  write(value) {
    mkdirSync(dirname(this.#file), { recursive: true, mode: 0o700 });
    writeFileSync(`${this.#file}.new`, `${JSON.stringify(value, null, 1)}\n`, { mode: 0o600 });
    renameSync(`${this.#file}.new`, this.#file);
  }
}
