// The owner's login. One account, no sign-up and no recovery by the page: only a salted scrypt hash is kept, in
// the data folder. The password is typed by the owner in the browser, straight to this server.
//
// The first password needs the setup key, which only the owner has. To choose a new one without knowing the old,
// delete admin.json in the data folder: the setup key works again.
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { RoomError } from './rooms.mjs';

const scryptAsync = promisify(scrypt);
// About 100 ms and 64 MB per try, on purpose.
const COST = { N: 1 << 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };
export const MIN_PASSWORD = 10;
const MAX_PASSWORD = 200;
export const goodPassword = (v) => typeof v === 'string' && v.length >= MIN_PASSWORD && v.length <= MAX_PASSWORD;
const IDLE_MS = 12 * 3600_000;
const LONGEST_MS = 7 * 24 * 3600_000;

const same = (a, b) => a.length === b.length && timingSafeEqual(a, b);
const digest = (v) => createHash('sha256').update(v).digest();

async function hash(password, salt = randomBytes(16)) {
  const key = await scryptAsync(password.normalize('NFC'), salt, 32, COST);
  return `scrypt.${COST.N}.${salt.toString('base64url')}.${key.toString('base64url')}`;
}

export class Admin {
  #saved;
  #save;
  #tokens;
  #setup;
  #now;
  #here = randomBytes(24).toString('base64url');
  /** One password check at a time: they are expensive, and nobody but the owner should be doing it. */
  #queue = Promise.resolve();

  /** `setupDigest` is the SHA-256 of the setup key, in hex, or empty. */
  constructor({ saved = null, save = () => {}, tokens, setupDigest = '', now = Date.now }) {
    this.#saved = saved;
    this.#save = save;
    this.#tokens = tokens;
    this.#setup = /^[0-9a-f]{64}$/.test(setupDigest) ? Buffer.from(setupDigest, 'hex') : null;
    this.#now = now;
  }

  /** The owner already chose a password. */
  get ready() {
    return !!this.#saved;
  }

  /** Is this the setup key, and is it still good for something? */
  opens(key) {
    return !this.ready && !!this.#setup && typeof key === 'string' && same(digest(key), this.#setup);
  }

  #check(password) {
    const run = this.#queue.then(async () => {
      if (!this.#saved || typeof password !== 'string' || password.length > MAX_PASSWORD) return false;
      const [, , salt, key] = this.#saved.password.split('.');
      const got = await hash(password, Buffer.from(salt, 'base64url'));
      return same(Buffer.from(got.split('.')[3], 'base64url'), Buffer.from(key, 'base64url'));
    });
    this.#queue = run.catch(() => {});
    return run;
  }

  async #choose(password) {
    if (!goodPassword(password)) throw new RoomError('password_short');
    this.#saved = { password: await hash(password), changed: this.#now() };
    this.#save(this.#saved);
    return this.#session(this.#now());
  }

  async setup(key, password) {
    if (!this.opens(key)) throw new RoomError('wrong_key', 403);
    return this.#choose(password);
  }

  /** Asked again before something serious, even with a session open. */
  async confirm(password) {
    if (!(await this.#check(password))) throw new RoomError('wrong_password', 403);
  }

  async login(password) {
    await this.confirm(password);
    return this.#session(this.#now());
  }

  /** Every other session ends: they belong to the old password. */
  async change(old, password) {
    await this.confirm(old);
    return this.#choose(password);
  }

  /** Changes with the password, and says nothing about it. What was allowed under the old password can tell. */
  get version() {
    return digest(this.#saved.password).toString('base64url').slice(0, 16);
  }

  #session(since) {
    return this.#tokens.seal({ admin: this.version, since, seen: this.#now() });
  }

  /** For the window of the server app: whoever sits at the computer needs no password. Ends with the program. */
  local() {
    return this.#tokens.seal({ admin: this.#here, since: 0, seen: 0 });
  }

  /** From that window, the password is chosen or changed without the old one. */
  async choose(password) {
    await this.#choose(password);
  }

  /** Null when it is not valid. Otherwise `{ local, renewed }`, with a new cookie once in a while. */
  session(cookie) {
    const s = this.#tokens.open(cookie);
    if (s?.admin === this.#here) return { local: true, renewed: null };
    if (!this.ready || !s || typeof s.admin !== 'string' || s.admin !== this.version) return null;
    const now = this.#now();
    if (now - s.seen > IDLE_MS || now - s.since > LONGEST_MS) return null;
    return { renewed: now - s.seen > 15 * 60_000 ? this.#session(s.since) : null };
  }
}
