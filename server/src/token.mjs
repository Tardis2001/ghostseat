// Seat token: encrypted and authenticated, only the server reads it and only the server makes it.
// It lets the person take the same place back after a network drop or a server restart.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

export class Tokens {
  #key;
  constructor(secret) {
    this.#key = createHash('sha256').update('ghostseat-token-v1:').update(secret).digest();
  }

  seal(payload) {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.#key, iv);
    const body = Buffer.concat([c.update(JSON.stringify(payload), 'utf8'), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64url');
  }

  /** The content, or null when the token is not ours. */
  open(token) {
    if (typeof token !== 'string' || token.length < 40 || token.length > 2048) return null;
    try {
      const raw = Buffer.from(token, 'base64url');
      const d = createDecipheriv('aes-256-gcm', this.#key, raw.subarray(0, 12));
      d.setAuthTag(raw.subarray(12, 28));
      return JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8'));
    } catch {
      return null;
    }
  }
}
