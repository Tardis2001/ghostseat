// Presence in the room: who is there, what each one is streaming and the messages between people.
// It is the only module that knows how to talk to the signaling server. Changing the way of talking, or putting a
// relay in between, changes only here.

import { log, markTrouble } from './log.mjs';
import { store } from './ui/dom.mjs';

export class ServerError extends Error {
  constructor(code, status) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

/** Answers that end the room for this person. The others are temporary. */
const FINAL = new Set(['removed', 'no_access', 'pass_in_use', 'room_ended', 'bad_token', 'room_full']);

/**
 * How often to poll. With the bell (WebSocket) on, almost never: it rings when there is
 * news. Without it, fast while someone is connecting and slowly after.
 */
const WITH_BELL_MS = 10_000;
const FAST_MS = 500;
const SLOW_MS = 2000;
const FAST_FOR_MS = 12_000;

const sleep = (ms, signal) =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => (clearTimeout(t), signal.removeEventListener('abort', done), resolve());
    const t = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });

/** The pass of a group (server/src/groups.mjs). The browser has it in a cookie that this code cannot read. */
const passes = globalThis.ghostseat ? { get: (base) => store.get('passes')?.[base], set: (base, v) => store.set('passes', { ...store.get('passes'), [base]: v }) } : null;

export async function call(base, path, body, { signal, timeout = 15_000 } = {}) {
  const limit = AbortSignal.timeout(timeout);
  if (passes) body = { ...body, client: 'app', pass: passes.get(base) };
  const r = await fetch(`${base}/api/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, limit]) : limit,
    credentials: passes ? 'omit' : 'same-origin',
  });
  const out = await r.json().catch(() => null);
  if (!r.ok || !out) throw new ServerError(out?.code ?? out?.error ?? 'no_answer', r.status);
  return out;
}

/** The address typed by a person, if there really is a signaling server there. */
export async function findServer(text) {
  const s = String(text ?? '').trim();
  let url;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    throw { code: 'bad_server' };
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === 'localhost')) throw { code: 'bad_server' };
  const about = await fetch(`${url.origin}/api/health`, { signal: AbortSignal.timeout(10_000), credentials: 'omit', cache: 'no-store' }).then((r) => r.json()).catch(() => null);
  if (typeof about?.boot !== 'string') throw { code: 'no_server' };
  return url.origin;
}

/** Does this device need a keyword to use this server? */
export const access = (base) => call(base, 'access', {});

/** Joins the group that has this keyword. The app also says which computer it is, so a reinstall is the same person. */
export async function enterGroup(base, { keyword, name }) {
  const { pass } = await call(base, 'access/enter', { keyword, name, device: globalThis.ghostseat?.device(base) });
  if (pass) passes?.set(base, pass);
}

export const look = (base, room) => call(base, 'look', { room });

/**
 * Events: `members` (the list changed), `message` (from someone), `online` (true/false) and
 * `ended` (code of the reason).
 */
export class Session extends EventTarget {
  #base;
  #token;
  #boot;
  #rev;
  #ack = 0;
  #n = Date.now();
  #outbox = [];
  #state = { screen: null, camera: false };
  #running = null;
  #nap = null;
  #again = false;
  #bell = null;
  #bellOk = false;
  #fastUntil = 0;

  constructor(base, welcome) {
    super();
    this.#base = base;
    this.room = welcome.room;
    /** The short code, to dictate. */
    this.short = welcome.short ?? '';
    /** When the room opened, in this page's clock: the computer's may be wrong. Null: unknown. */
    this.openedAt = Number.isFinite(welcome.age) ? performance.now() - welcome.age : null;
    this.me = welcome.me;
    this.ice = welcome.ice;
    this.members = welcome.members;
    this.online = true;
    this.#token = welcome.token;
    this.#boot = welcome.boot;
    this.#rev = welcome.rev;
  }

  static async create(base, { name, password, client, createCode }) {
    return new Session(base, await call(base, 'rooms', { name, password, client, createCode }));
  }

  static async join(base, { room, name, password, client }) {
    return new Session(base, await call(base, 'join', { room, name, password, client }));
  }

  get self() {
    return this.members.find((m) => m.id === this.me);
  }

  get link() {
    return `${this.#base}/s/${this.room}`;
  }

  member(id) {
    return this.members.find((m) => m.id === id);
  }

  start() {
    if (this.#running) return;
    this.#running = new AbortController();
    this.#hurry();
    this.#loop(this.#running.signal);
    this.#ring(this.#running.signal);
  }

  /** Tells the room what this person is streaming. */
  setState(change) {
    this.#state = { ...this.#state, ...change };
    this.#wake();
  }

  /** Sends a message to someone in the room. If the network drops, it waits and goes later. */
  send(to, type, media, call, data) {
    this.#n = Math.max(this.#n + 1, Date.now());
    this.#outbox.push({ n: this.#n, to, type, media, call, data });
    if (this.#outbox.length > 200) this.#outbox.shift();
    this.#hurry();
    this.#wake();
  }

  async remove(id) {
    await call(this.#base, 'remove', { token: this.#token, id });
  }

  leave() {
    this.#stop();
    // It goes even if the page is closing.
    const body = JSON.stringify({ token: this.#token });
    fetch(`${this.#base}/api/leave`, { method: 'POST', body, keepalive: true, headers: { 'content-type': 'application/json' } }).catch(() => {});
  }

  #stop() {
    this.#running?.abort();
    this.#running = null;
    this.#bell?.close();
  }

  #hurry() {
    this.#fastUntil = Date.now() + FAST_FOR_MS;
  }

  /** There is something new to send or fetch: do not wait for the next poll. */
  #wake() {
    this.#again = true;
    this.#nap?.abort();
  }

  /** Opens the bell. If it does not open or falls, the polls manage by themselves. */
  async #ring(signal) {
    for (let failures = 0; !signal.aborted && failures < 6; ) {
      const ws = (this.#bell = new WebSocket(`${this.#base.replace(/^http/, 'ws')}/api/wake`));
      const since = Date.now();
      await new Promise((closed) => {
        ws.onopen = () => ws.send(this.#token);
        ws.onmessage = () => {
          this.#bellOk = true;
          this.#wake();
        };
        ws.onclose = closed;
      });
      this.#bellOk = false;
      if (!signal.aborted) log('room', `the bell fell after ${Math.round((Date.now() - since) / 1000)} s`);
      failures = Date.now() - since > 60_000 ? 0 : failures + 1;
      await sleep(2000 * 2 ** failures, signal);
    }
  }

  async #loop(signal) {
    let failures = 0;
    while (!signal.aborted) {
      const send = this.#outbox.slice(0, 60);
      this.#again = false;
      try {
        const r = await call(this.#base, 'sync', { token: this.#token, boot: this.#boot, rev: this.#rev, ack: this.#ack, state: this.#state, send }, { signal });
        this.#outbox = this.#outbox.filter((m) => !send.includes(m));
        failures = 0;
        this.#setOnline(true);
        this.#take(r);
      } catch (e) {
        if (signal.aborted) return;
        if (FINAL.has(e.code)) return this.#end(e.code);
        failures++;
        if (failures > 1) this.#setOnline(false);
        await sleep(e.code === 'slow_down' ? 5000 : Math.min(5000, 400 * 2 ** failures), signal);
        continue;
      }
      if (this.#outbox.length || this.#again) continue;
      this.#nap = new AbortController();
      const every = this.#bellOk ? WITH_BELL_MS : Date.now() < this.#fastUntil ? FAST_MS : SLOW_MS;
      await sleep(every, AbortSignal.any([signal, this.#nap.signal]));
      this.#nap = null;
    }
  }

  #take(r) {
    if (r.boot !== this.#boot) {
      // The server restarted and rebuilt the room: the message count starts over.
      log('room', 'the server restarted and the room was rebuilt');
      this.#boot = r.boot;
      this.#ack = 0;
    }
    if (r.token) this.#token = r.token;
    if (r.short) this.short = r.short;
    if (Number.isFinite(r.age)) this.openedAt = performance.now() - r.age;
    if (r.members) {
      this.#rev = r.rev;
      this.members = r.members;
      this.dispatchEvent(new CustomEvent('members'));
    }
    for (const m of r.messages) {
      if (m.seq <= this.#ack) continue;
      this.#ack = m.seq;
      this.#hurry();
      this.dispatchEvent(new CustomEvent('message', { detail: m }));
    }
  }

  #setOnline(on) {
    if (this.online === on) return;
    this.online = on;
    log('room', on ? 'talking to the server again' : 'no answer from the server');
    this.dispatchEvent(new CustomEvent('online', { detail: on }));
  }

  #end(code) {
    log('room', `ended: ${code}`);
    // Being removed, or the end of the room, has a reason the person sees. The rest dropped them out.
    if (!['removed', 'room_ended'].includes(code)) markTrouble('room');
    this.#stop();
    this.dispatchEvent(new CustomEvent('ended', { detail: code }));
  }
}
