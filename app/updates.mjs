// Keeps the app up to date: looks for a new version, brings it in the background and leaves it ready for the
// next time the app opens. It never restarts anything by itself, and does nothing while someone is in a room.
//
// Where a version comes from depends on how the app was installed:
//   flatpakSource  the Flatpak repository. Flatpak checks the GPG signature and swaps versions.
//   fileSource     a signed list of files in the latest release (Windows installer and AppImage).
import { createHash, createPublicKey, verify } from 'node:crypto';
import { chmodSync, copyFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const FIRST_MS = 4000;
const EVERY_MS = 4 * 3600_000;
const RETRY_MS = 20 * 60_000;
/** Looking for a version is a few small answers. One that never comes must not leave the button dead. */
const FIND_MS = 30_000;

const parse = (v) => {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9a-z.-]+))?$/i.exec(v ?? '');
  return m && { core: m.slice(1, 4).map(Number), pre: m[4]?.split('.') ?? null };
};

/** Is `a` a later version than `b`? 0.5.0-beta comes before 0.5.0. Anything unreadable is not. */
export function newer(a, b) {
  const [x, y] = [parse(a), parse(b)];
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i] > y.core[i];
  if (!x.pre || !y.pre) return !x.pre && !!y.pre;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const [p, q] = [x.pre[i], y.pre[i]];
    if (p === q) continue;
    if (p === undefined || q === undefined) return q === undefined;
    const [n, m] = [p, q].map((s) => (/^\d+$/.test(s) ? Number(s) : NaN));
    if (Number.isNaN(n) !== Number.isNaN(m)) return Number.isNaN(n);
    return Number.isNaN(n) ? p > q : n > m;
  }
  return false;
}

/** The list of files, only if our key signed exactly these bytes. */
export function readManifest(bytes, signature, key) {
  if (!verify(null, bytes, createPublicKey(key), Buffer.from(signature, 'base64'))) throw new Error('bad signature');
  const m = JSON.parse(bytes.toString('utf8'));
  if (!parse(m.version) || typeof m.files !== 'object') throw new Error('bad manifest');
  return m;
}

async function sha256(file) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

/** Downloads a file whose size and checksum are already known. It only gets its name after it is checked. */
export async function download(url, file, { size, sha256: want, progress = () => {}, signal }) {
  if (existsSync(file) && (await sha256(file)) === want) return;
  mkdirSync(dirname(file), { recursive: true });
  const part = `${file}.part`;
  rmSync(file, { force: true });
  const r = await fetch(url, { signal, cache: 'no-store' });
  if (!r.ok) throw new Error(`${basename(file)}: ${r.status}`);
  let got = 0;
  await pipeline(Readable.fromWeb(r.body), async function* (chunks) {
    for await (const c of chunks) {
      got += c.length;
      if (got > size) throw new Error('too big');
      progress(Math.floor((got / size) * 100));
      yield c;
    }
  }, createWriteStream(part), { signal });
  if ((await sha256(part)) !== want) {
    rmSync(part, { force: true });
    throw new Error('bad checksum');
  }
  renameSync(part, file);
}

/**
 * Versions published as files. `platform` picks the entry in the list. `install` receives the checked file as
 * soon as it arrives, `restart` when the person asks for it, and `quit` when the app closes. `version()` is the one
 * running now.
 */
export function fileSource({ feed, key, dir, platform, version, install, restart, quit }) {
  let ready = null;
  const get = async (name, signal) => {
    const r = await fetch(`${feed}/${name}`, { signal, cache: 'no-store' });
    if (!r.ok) throw new Error(`${name}: ${r.status}`);
    return r;
  };
  return {
    async find(signal) {
      const bytes = Buffer.from(await (await get('update.json', signal)).arrayBuffer());
      const signature = await (await get('update.json.sig', signal)).text();
      const m = readManifest(bytes, signature, key);
      const file = m.files[platform];
      return file && newer(m.version, version()) ? { version: m.version, ...file } : null;
    },
    async bring({ name, size, sha256: want }, progress, signal) {
      if (basename(name) !== name || !/^[0-9a-f]{64}$/.test(want)) throw new Error('bad manifest');
      mkdirSync(dir, { recursive: true });
      const file = join(dir, name);
      for (const f of readdirSync(dir)) if (f !== name) rmSync(join(dir, f), { recursive: true, force: true });
      await download(`${feed}/${name}`, file, { size, sha256: want, progress, signal });
      await install?.(file);
      ready = file;
    },
    restart: () => restart(ready),
    quit: () => ready && quit?.(ready),
  };
}

/** Swaps an AppImage in place. The one that is running keeps working until it closes. */
export function replaceFile(from, to) {
  const next = join(dirname(to), `.${basename(to)}.new`);
  try {
    copyFileSync(from, next);
    chmodSync(next, 0o755);
    renameSync(next, to);
  } finally {
    rmSync(next, { force: true });
  }
}

/** `host` and `sandbox` come from sandbox.mjs. */
export function flatpakSource({ host, sandbox }) {
  const base = sandbox.root.split(`/app/${sandbox.id}/`)[0];
  const system = base.startsWith('/var/');
  const run = (signal, ...args) => host.run('env', [...(system ? [] : [`FLATPAK_USER_DIR=${base}`]), 'flatpak', ...args], { signal, timeout: 15 * 60_000 });
  const where = system ? '--system' : '--user';
  const info = async (signal, what) => (await run(signal, 'info', where, what, sandbox.id)).trim();
  const named = async (signal) => /^\s*Version:\s*(\S+)/m.exec(await run(signal, 'info', where, sandbox.id))?.[1] ?? '';
  return {
    async find(signal) {
      // Someone may have updated it by hand: then it is just a matter of opening again.
      if ((await info(signal, '--show-commit')) !== sandbox.commit) return { version: await named(signal), here: true };
      const origin = await info(signal, '--show-origin');
      const latest = (await run(signal, 'remote-info', where, '--show-commit', origin, sandbox.id)).trim();
      return latest === sandbox.commit ? null : { version: '' };
    },
    async bring(found, _progress, signal) {
      if (found.here) return;
      await run(signal, 'update', where, '--app', '--assumeyes', '--noninteractive', sandbox.id);
      if ((await info(signal, '--show-commit')) === sandbox.commit) throw new Error('nothing changed');
      found.version = await named(signal);
    },
    /** Waits outside the sandbox for this copy to close, then opens the new one. */
    async restart() {
      const script = 'for i in $(seq 100); do flatpak ps --columns=instance | grep -qx "$0" || break; sleep 0.1; done; exec flatpak run "$1" "$2"';
      await host.start(script, [sandbox.instance, where, sandbox.id], system ? {} : { FLATPAK_USER_DIR: base });
    },
  };
}

/**
 * `state.status`: idle, checking, latest, waiting (there is a new one, but someone is in a room), downloading, ready, failed, or off when this copy cannot update
 * itself. `state.version` is the new version, and `state.percent` how much has arrived, or null.
 */
export class Updates {
  #source;
  #onChange;
  #log;
  #busy = false;
  #running = null;
  #timer = null;
  #due = true;
  /** Restarting already installs it: closing must not do it again. */
  #leaving = false;

  constructor({ source, onChange, log = () => {} }) {
    this.#source = source;
    this.#onChange = onChange;
    this.#log = log;
    this.state = { status: source ? 'idle' : 'off', version: '', percent: null };
  }

  start() {
    if (this.#source) this.#later(FIRST_MS);
  }

  /** In a room, nothing is downloaded: the connection belongs to the stream. Looking for a version is fine. */
  setBusy(on) {
    this.#busy = on;
    if (on && this.state.status === 'downloading') this.#running?.abort();
    else if (!on && this.#due && this.#source) this.#later(FIRST_MS);
  }

  #later(ms) {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.check(), ms);
    this.#timer.unref?.();
  }

  #set(change) {
    this.state = { ...this.state, ...change };
    this.#onChange(this.state);
  }

  async check() {
    if (!this.#source || this.#running || this.state.status === 'ready') return;
    const stop = (this.#running = new AbortController());
    const { signal } = stop;
    const late = setTimeout(() => stop.abort(new Error('no answer')), FIND_MS);
    this.#due = false;
    this.#set({ status: 'checking', percent: null });
    try {
      const found = await this.#source.find(signal);
      clearTimeout(late);
      if (!found) this.#set({ status: 'latest' });
      else if (this.#busy) {
        // In a room it only says so. Leaving the room brings it.
        this.#due = true;
        this.#set({ status: 'waiting', version: found.version });
      } else {
        this.#set({ status: 'downloading', version: found.version });
        let last = 0;
        await this.#source.bring(found, (percent) => percent !== last && this.#set({ percent: (last = percent) }), signal);
        this.#log(`version ${found.version} is ready`);
        this.#set({ status: 'ready', version: found.version, percent: null });
      }
    } catch (e) {
      this.#due = true;
      const entered = signal.aborted && signal.reason?.message !== 'no answer';
      if (!entered) this.#log(`update: ${String(e.stderr || signal.reason?.message || e.message).trim().split('\n').at(-1)}`);
      this.#set({ status: entered ? 'idle' : 'failed', percent: null });
    }
    clearTimeout(late);
    this.#running = null;
    // Someone may have left the room while it was looking.
    if (this.state.status !== 'ready') this.#later(this.state.status === 'waiting' && !this.#busy ? FIRST_MS : this.#due ? RETRY_MS : EVERY_MS);
  }

  /** For the Flatpak, resolves when the app may close. The others close it themselves. */
  async restart() {
    if (this.state.status !== 'ready' || this.#leaving) return;
    this.#leaving = true;
    await this.#source.restart();
  }

  /** The new version took over without this program closing: start looking for the one after it. */
  again() {
    this.#set({ status: 'idle', version: '' });
    this.#later(EVERY_MS);
  }

  /** The app is closing. */
  quit() {
    clearTimeout(this.#timer);
    this.#running?.abort();
    if (this.state.status === 'ready' && !this.#leaving) this.#source.quit?.();
  }
}
