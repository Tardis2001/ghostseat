// Limit of tries per minute. The keys are scrambled with a value that changes every time the process starts, and
// vanish in minutes: they only serve to count, not to identify anyone.
import { createHash, randomBytes } from 'node:crypto';

export class RateLimiter {
  #buckets = new Map();
  #salt = randomBytes(16);
  #now;
  #maxKeys;
  constructor({ now = Date.now, maxKeys = 20_000 } = {}) {
    this.#now = now;
    this.#maxKeys = maxKeys;
  }

  #key(scope, who) {
    return createHash('sha256').update(this.#salt).update(`${scope}|${who}`).digest('base64url').slice(0, 22);
  }

  /** Counts one try. False when it went over `max` within `windowMs`. */
  take(scope, who, max, windowMs = 60_000) {
    const key = this.#key(scope, who);
    const now = this.#now();
    let b = this.#buckets.get(key);
    if (!b || now >= b.until) {
      if (this.#buckets.size >= this.#maxKeys) this.sweep();
      if (this.#buckets.size >= this.#maxKeys) return false;
      b = { n: 0, until: now + windowMs };
      this.#buckets.set(key, b);
    }
    b.n += 1;
    return b.n <= max;
  }

  /** If the next try still fits, without counting it. */
  allows(scope, who, max) {
    const b = this.#buckets.get(this.#key(scope, who));
    return !b || this.#now() >= b.until || b.n < max;
  }

  sweep() {
    const now = this.#now();
    for (const [k, b] of this.#buckets) if (now >= b.until) this.#buckets.delete(k);
  }
}
