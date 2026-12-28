// The rooms, only in memory. Pure logic: the clock and the random numbers come from outside, for testing.
import { randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);

// Without letters and numbers that look alike (0/o, 1/l/i). 31^12 is about 59 bits.
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const CODE_RE = /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/;

// The short code is to be dictated: 6 letters and numbers. No vowels, so it never forms a word. There are 480 million
// combinations, and whoever misses too much is blocked (app.mjs).
const SHORT_ALPHABET = 'bcdfghjkmnpqrstvwxyz23456789';
const SHORT_RE = new RegExp(`^[${SHORT_ALPHABET}]{6}$`);

export const COLORS = 8;
const MAX_NAME = 24;
const MAX_MAILBOX = 400;
const MAX_MAILBOX_BYTES = 512 * 1024;
const MAX_DATA_BYTES = 64 * 1024;

/** Kinds of message one person sends to another. `screen` only comes from whoever uses the app. */
const MESSAGE_TYPES = new Set(['watch', 'answer', 'candidates', 'unwatch', 'refuse']);
const MEDIA = new Set(['screen', 'camera']);

export class RoomError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

export function newRoomCode() {
  let s = '';
  for (let i = 0; i < 12; i++) s += (i && i % 4 === 0 ? '-' : '') + ALPHABET[randomInt(ALPHABET.length)];
  return s;
}

export const newShortCode = () => Array.from({ length: 6 }, () => SHORT_ALPHABET[randomInt(SHORT_ALPHABET.length)]).join('');

/** The short code as the person typed it: with a space, a dash or capitals. Null if it cannot be one. */
export function readShortCode(v) {
  const s = typeof v === 'string' && v.length < 20 ? v.toLowerCase().replace(/[\s.-]/g, '') : '';
  return SHORT_RE.test(s) ? s : null;
}

export const isRoomCode = (v) => typeof v === 'string' && CODE_RE.test(v);

export function cleanName(v) {
  if (typeof v !== 'string') return '';
  // Takes out control characters, direction marks and repeated spaces: a name cannot mess up the screen.
  const s = v.normalize('NFC').replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/g, ' ').trim();
  return [...s].slice(0, MAX_NAME).join('');
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, 32);
  return `${salt.toString('base64url')}.${key.toString('base64url')}`;
}

export async function checkPassword(password, stored) {
  const [salt, key] = stored.split('.').map((p) => Buffer.from(p, 'base64url'));
  const got = await scryptAsync(String(password ?? ''), salt, 32);
  return timingSafeEqual(got, key);
}

/** The most there can ever be, whatever the owner chooses (room-limits.mjs). */
export const MOST_ROOMS = 1000;
export const MOST_MEMBERS = 30;

export class Rooms {
  #rooms = new Map();
  /** From the short code to the room. It only exists while the room does. */
  #shorts = new Map();
  #now;
  /** Says there is news for someone. */
  onWake = () => {};

  constructor({ now = Date.now, maxRooms = 40, maxMembers = 10, awayMs = 40_000, dropMs = 150_000, hungAwayMs = 6000, hungDropMs = 60_000 } = {}) {
    this.#now = now;
    this.maxRooms = maxRooms;
    this.maxMembers = maxMembers;
    this.awayMs = awayMs;
    this.dropMs = dropMs;
    // With the bell down, the person polls every 2 seconds: a short silence already says they dropped.
    this.hungAwayMs = hungAwayMs;
    this.hungDropMs = hungDropMs;
  }

  get size() {
    return this.#rooms.size;
  }

  get(code) {
    return this.#rooms.get(code);
  }

  byShort(short) {
    return this.#shorts.get(short);
  }

  #drop(room) {
    this.#rooms.delete(room.code);
    this.#shorts.delete(room.short);
  }

  create({ code = newRoomCode(), short = null, password = null, ownerId = null, createdAt = this.#now(), back = false } = {}) {
    // A room that was open before a restart comes back even if the owner lowered the limit meanwhile.
    const max = back ? Math.max(this.maxRooms, MOST_ROOMS) : this.maxRooms;
    if (this.#rooms.size >= max) this.sweep();
    if (this.#rooms.size >= max) throw new RoomError('too_many_rooms', 503);
    if (this.#rooms.has(code)) throw new RoomError('room_exists', 409);
    // A room that comes back after a restart keeps the same code, unless another one already has it.
    while (!short || this.#shorts.has(short)) short = newShortCode();
    const room = { code, short, password, ownerId, members: new Map(), removed: new Set(), rev: 1, createdAt: Math.min(createdAt, this.#now()) };
    this.#rooms.set(code, room);
    this.#shorts.set(short, room);
    return room;
  }

  /** How long the room has been open, in ms. It goes on counting after a restart. */
  age(room) {
    return this.#now() - room.createdAt;
  }

  /**
   * Puts someone in the room. `id` only comes from a seat token: it is the same person coming back. `holder` is who
   * holds the pass of a group (groups.mjs), when the server asks for one. `returning`: they had a seat before a restart.
   */
  enter(room, { id, name, client, order, holder = null, returning = false }) {
    if (id && room.removed.has(id)) throw new RoomError('removed', 403);
    const back = id && room.members.get(id);
    if (back) {
      this.touch(room, back);
      return back;
    }
    if (room.members.size >= (returning ? Math.max(this.maxMembers, MOST_MEMBERS) : this.maxMembers)) throw new RoomError('room_full', 409);
    const member = {
      id: id ?? randomBytes(9).toString('base64url'),
      base: name,
      n: this.#nameNumber(room, name, order?.n),
      color: this.#color(room, order?.color),
      client,
      holder,
      screen: null,
      camera: false,
      watching: [],
      seen: this.#now(),
      away: false,
      hung: false,
      seq: 0,
      box: [],
      boxBytes: 0,
      lastSent: 0,
    };
    room.members.set(member.id, member);
    this.#changed(room);
    return member;
  }

  /** The lowest free number: the second "Jonas" is "Jonas (2)". */
  #nameNumber(room, name, wanted) {
    const key = name.toLocaleLowerCase('pt-BR');
    const used = new Set();
    for (const m of room.members.values()) if (m.base.toLocaleLowerCase('pt-BR') === key) used.add(m.n);
    if (wanted && !used.has(wanted)) return wanted;
    let n = 1;
    while (used.has(n)) n++;
    return n;
  }

  /** The least used colour in the room, so nobody gets confused. */
  #color(room, wanted) {
    const count = Array(COLORS).fill(0);
    for (const m of room.members.values()) count[m.color]++;
    if (Number.isInteger(wanted) && wanted >= 0 && wanted < COLORS && count[wanted] === 0) return wanted;
    const least = Math.min(...count);
    const free = count.flatMap((c, i) => (c === least ? [i] : []));
    return free[randomInt(free.length)];
  }

  /** The person's bell went down. If they do not poll soon, they went down too. */
  hungUp(id) {
    for (const room of this.#rooms.values()) {
      const m = room.members.get(id);
      if (m) return void (m.hung = true);
    }
  }

  /** How many rooms and people there are now, without saying which. */
  count() {
    let people = 0;
    for (const room of this.#rooms.values()) for (const m of room.members.values()) if (!m.away) people++;
    return { rooms: this.#rooms.size, people };
  }

  touch(room, member) {
    member.seen = this.#now();
    member.hung = false;
    if (member.away) {
      member.away = false;
      this.#changed(room);
    }
  }

  /** What the person is streaming now. */
  setState(room, member, state) {
    if (!state || typeof state !== 'object') return;
    let screen = null;
    if (state.screen) {
      if (member.client !== 'app') throw new RoomError('stream_only_in_app', 403);
      const { w, h, fps, audio, kind } = state.screen;
      const int = (v, max) => (Number.isInteger(v) && v > 0 && v <= max ? v : 0);
      screen = { w: int(w, 7680), h: int(h, 4320), fps: int(fps, 240), audio: audio === true, kind: kind === 'window' || kind === 'test' ? kind : 'screen' };
    }
    const camera = state.camera === true;
    // Whose streams this person is watching, so everyone sees who watches what.
    const watching = (Array.isArray(state.watching) ? state.watching : []).filter((id) => id !== member.id && room.members.has(id)).slice(0, room.members.size);
    if (watching.join() !== member.watching.join()) {
      member.watching = [...new Set(watching)];
      this.#changed(room);
    }
    if (JSON.stringify(screen) !== JSON.stringify(member.screen) || camera !== member.camera) {
      member.screen = screen;
      member.camera = camera;
      this.#changed(room);
    }
  }

  /** Delivers a message from one person to another in the same room. */
  send(room, from, msg) {
    if (!msg || typeof msg !== 'object' || !MESSAGE_TYPES.has(msg.type) || !MEDIA.has(msg.media)) throw new RoomError('bad_message');
    // The server also blocks screen streaming from the browser, not just the button.
    if (msg.type === 'answer' && msg.media === 'screen' && from.client !== 'app') throw new RoomError('stream_only_in_app', 403);
    // `n` grows with each message: a repeated send, after a network drop, does not arrive twice.
    if (!Number.isInteger(msg.n) || msg.n <= from.lastSent) return false;
    const to = room.members.get(msg.to);
    from.lastSent = msg.n;
    if (!to || to === from) return false;
    const data = JSON.stringify(msg.data ?? null);
    if (data.length > MAX_DATA_BYTES) throw new RoomError('message_too_large', 413);
    if (to.box.length >= MAX_MAILBOX || to.boxBytes + data.length > MAX_MAILBOX_BYTES) return false;
    to.seq++;
    to.boxBytes += data.length;
    to.box.push({ seq: to.seq, size: data.length, msg: { from: from.id, type: msg.type, media: msg.media, call: String(msg.call ?? '').slice(0, 32), data: msg.data ?? null } });
    this.onWake(to.id);
    return true;
  }

  /** Messages the person has not confirmed yet. */
  collect(member, ack) {
    if (Number.isInteger(ack)) {
      while (member.box.length && member.box[0].seq <= ack) member.boxBytes -= member.box.shift().size;
    }
    return member.box.map((b) => ({ seq: b.seq, ...b.msg }));
  }

  leave(room, id, keep = false) {
    if (!room.members.delete(id)) return;
    this.#changed(room);
    if (room.members.size === 0 && !keep) this.#drop(room);
  }

  /** Whoever created the room takes someone out of it. */
  remove(room, by, id) {
    if (room.ownerId !== by.id) throw new RoomError('only_the_owner', 403);
    if (id === by.id || !room.members.has(id)) throw new RoomError('not_here', 404);
    room.removed.add(id);
    this.leave(room, id);
    this.onWake(id);
  }

  /**
   * A pass is good for one person in one room at a time, so a copy of it brings nobody else in and nobody fills the
   * server with rooms. Entering another room leaves the one before. `id` is a seat that already exists: it gives way
   * to the one that came after it. `into` is the room being entered: it does not end for being empty meanwhile.
   */
  claim(holder, { id = null, into = null } = {}) {
    for (const room of [...this.#rooms.values()]) {
      for (const m of [...room.members.values()]) {
        if (m.holder !== holder || m.id === id) continue;
        if (id && !m.away) throw new RoomError('pass_in_use', 409);
        room.removed.add(m.id);
        this.leave(room, m.id, room === into);
        this.onWake(m.id);
      }
    }
  }

  /** Who holds a pass and is in a room now. */
  holders() {
    const out = new Set();
    for (const room of this.#rooms.values()) for (const m of room.members.values()) if (m.holder && !m.away) out.add(m.holder);
    return out;
  }

  /** The owner of the server took these people out of their group: they leave every room at once. */
  expel(holders) {
    const gone = new Set(holders);
    for (const room of [...this.#rooms.values()]) {
      for (const m of [...room.members.values()]) {
        if (!gone.has(m.holder)) continue;
        room.removed.add(m.id);
        this.leave(room, m.id);
        this.onWake(m.id);
      }
    }
  }

  list(room) {
    return [...room.members.values()].map((m) => ({
      id: m.id,
      name: m.n > 1 ? `${m.base} (${m.n})` : m.base,
      color: m.color,
      client: m.client,
      owner: m.id === room.ownerId,
      screen: m.screen,
      camera: m.camera,
      watching: m.watching,
      away: m.away,
    }));
  }

  #changed(room) {
    room.rev++;
    for (const id of room.members.keys()) this.onWake(id);
  }

  /** Marks who went missing and takes out who did not come back. An empty room vanishes. */
  sweep() {
    const now = this.#now();
    for (const room of this.#rooms.values()) {
      for (const m of [...room.members.values()]) {
        const quiet = now - m.seen;
        if (quiet > (m.hung ? this.hungDropMs : this.dropMs)) this.leave(room, m.id);
        else if (quiet > (m.hung ? this.hungAwayMs : this.awayMs) && !m.away) {
          m.away = true;
          this.#changed(room);
        }
      }
      if (room.members.size === 0 && now - room.createdAt > this.dropMs) this.#drop(room);
    }
  }
}
