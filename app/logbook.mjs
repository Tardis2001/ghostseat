// The log on this computer: a single file, where each time the app opens adds a session. It never leaves the computer by
// itself, and the lines already come without anything personal (web/js/log.mjs). Past its size, the oldest sessions go.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const MAX_BYTES = 2 * 1048576;
/** After taking the oldest out, there is room for a while. */
const KEEP_BYTES = 1.5 * 1048576;
const START = '=== Opened ';
const END = '=== Closed ';
const stamp = () => `${new Date().toISOString().slice(0, 19)}Z`;

/** The sessions of a log, from the oldest to the newest. */
export const sessions = (text) => text.split(/^(?==== Opened )/m).filter((s) => s.startsWith(START));

/** The newest sessions that fit. One that does not fit alone keeps its end. */
export function trim(text, max) {
  const out = [];
  let size = 0;
  for (const s of sessions(text).reverse()) {
    const n = Buffer.byteLength(s);
    if (size + n > max) {
      if (!out.length) {
        const lines = s.split('\n');
        const head = lines.shift();
        const kept = [];
        for (let left = max - Buffer.byteLength(head) - 40; lines.length && left > 0;) kept.unshift(lines.pop()), (left -= Buffer.byteLength(kept[0]) + 1);
        out.push([head, '(the start of this session is gone)', ...kept].join('\n'));
      }
      break;
    }
    out.push(s);
    size += n;
  }
  return out.reverse().join('');
}

export class Logbook {
  #file;
  #size = 0;
  #open = false;
  #waiting = [];
  #timer = null;

  /** `about` describes this copy: version and system. A disk that refuses to write never gets in the way of the app. */
  constructor(file, about) {
    this.#file = file;
    /** The session before, when it did not end as it should. */
    this.broken = '';
    try {
      mkdirSync(dirname(file), { recursive: true });
      let text = existsSync(file) ? readFileSync(file, 'utf8') : '';
      const last = sessions(text).at(-1) ?? '';
      if (last && !last.includes(`\n${END}`)) this.broken = last.trimEnd();
      if (Buffer.byteLength(text) > MAX_BYTES) this.#replace((text = trim(text, KEEP_BYTES)));
      this.#size = Buffer.byteLength(text);
      this.#open = true;
      this.#write(`${text && !text.endsWith('\n') ? '\n' : ''}${START}${stamp()}, ${about}\n`);
    } catch {
      this.#open = false;
    }
  }

  #replace(text) {
    writeFileSync(`${this.#file}.new`, text, { mode: 0o600 });
    renameSync(`${this.#file}.new`, this.#file);
  }

  #write(text) {
    if (!this.#open) return;
    try {
      appendFileSync(this.#file, text, { mode: 0o600 });
      if ((this.#size += Buffer.byteLength(text)) <= MAX_BYTES) return;
      this.#replace(trim(readFileSync(this.#file, 'utf8'), KEEP_BYTES));
      this.#size = statSync(this.#file).size;
    } catch {
      this.#open = false; // A full disk, or a folder that went away.
    }
  }

  /** Lines go together, a few times per second at most. */
  add(line) {
    this.#waiting.push(String(line).replace(/[\r\n]+/g, ' ').replace(/^=== /, '').slice(0, 400));
    this.#timer ??= setTimeout(() => this.flush(), 300);
    this.#timer.unref?.();
  }

  flush() {
    clearTimeout(this.#timer);
    this.#timer = null;
    if (this.#waiting.length) this.#write(`${this.#waiting.splice(0).join('\n')}\n`);
  }

  /** Everything that is kept, for a file the person asks for. */
  text() {
    this.flush();
    try {
      return readFileSync(this.#file, 'utf8');
    } catch {
      return '';
    }
  }

  /** The app is closing as it should. */
  close() {
    this.flush();
    this.#write(`${END}${stamp()}\n`);
    this.#open = false;
  }
}
