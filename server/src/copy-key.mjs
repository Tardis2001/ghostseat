// A key that only downloads the copy of the groups, for a program that saves one before each update. The panel shows it
// once, and only a digest stays here. The file still opens only with the password of the panel, so whoever finds the
// key can neither read the groups nor change anything. A new password ends it, like it ends the sessions.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { lockOf, sealWith } from './backup.mjs';
import { RoomError } from './rooms.mjs';

const digest = (v) => createHash('sha256').update(v).digest();

export class CopyKey {
  #saved;
  #save;
  #tokens;
  #version;
  #now;

  /** `version` says which password of the panel is in use now. */
  constructor({ saved = null, save = () => {}, tokens, version, now = Date.now }) {
    this.#saved = saved;
    this.#save = save;
    this.#tokens = tokens;
    this.#version = version;
    this.#now = now;
  }

  get #good() {
    return !!this.#saved && this.#saved.version === this.#version();
  }

  /** For the panel: when it was made and last used, or null. */
  about() {
    return this.#good ? { made: this.#saved.made, used: this.#saved.used } : null;
  }

  /** `password` was already checked. Replaces the key there was. */
  async make(password) {
    const version = this.#version();
    const { salt, key } = await lockOf(password);
    // Making the lock takes a moment: the password may have changed meanwhile.
    if (version !== this.#version()) throw new RoomError('wrong_password', 403);
    const secret = randomBytes(32).toString('base64url');
    this.#write({
      version, digest: digest(secret).toString('hex'), made: this.#now(), used: null,
      lock: this.#tokens.seal({ salt: salt.toString('base64'), key: key.toString('base64') }),
    });
    return secret;
  }

  remove() {
    this.#write(null);
  }

  /** The file, for whoever has the key. `content` is only asked for after the key is right. */
  copy(secret, content) {
    const right = this.#good && typeof secret === 'string' && timingSafeEqual(digest(secret), Buffer.from(this.#saved.digest, 'hex'));
    const lock = right && this.#tokens.open(this.#saved.lock);
    if (!lock) throw new RoomError('wrong_key', 403);
    const file = sealWith(content(), { salt: Buffer.from(lock.salt, 'base64'), key: Buffer.from(lock.key, 'base64') });
    this.#write({ ...this.#saved, used: this.#now() });
    return file;
  }

  #write(value) {
    this.#save(value);
    this.#saved = value;
  }
}
