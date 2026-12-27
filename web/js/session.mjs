// A presença na sala: quem está, o que cada um transmite e os recados entre as pessoas.
// É o único módulo que sabe falar com o ponto de encontro. Trocar a forma de falar, ou pôr um
// repassador no meio, muda só aqui.

import { log } from './log.mjs';

export class ServerError extends Error {
  constructor(code, status) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

/** Respostas que encerram a sala para esta pessoa. As outras são passageiras. */
const FINAL = new Set(['removido', 'sala_acabou', 'comprovante_invalido', 'sala_cheia']);

/**
 * De quanto em quanto tempo consultar. Com a campainha (WebSocket) ligada, quase nunca: ela avisa
 * quando há novidade. Sem ela, rápido enquanto alguém conecta e devagar depois.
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

export async function call(base, path, body, { signal, timeout = 15_000 } = {}) {
  const limit = AbortSignal.timeout(timeout);
  const r = await fetch(`${base}/api/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, limit]) : limit,
    credentials: 'omit',
  });
  const out = await r.json().catch(() => null);
  if (!r.ok || !out) throw new ServerError(out?.error ?? 'sem_resposta', r.status);
  return out;
}

export const look = (base, room) => call(base, 'look', { room });

/**
 * Eventos: `members` (lista mudou), `message` (recado de alguém), `online` (true/false) e
 * `ended` (código do motivo).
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
    /** O código curto, para ditar. */
    this.short = welcome.short ?? '';
    /** Quando a sala abriu, no relógio desta página: o do computador pode estar errado. Null: não se sabe. */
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

  /** Conta para a sala o que esta pessoa está transmitindo. */
  setState(change) {
    this.#state = { ...this.#state, ...change };
    this.#wake();
  }

  /** Manda um recado para alguém da sala. Se a internet cair, ele espera e vai depois. */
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
    // Vai mesmo se a página estiver fechando.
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

  /** Há algo novo para mandar ou buscar: não espera a próxima consulta. */
  #wake() {
    this.#again = true;
    this.#nap?.abort();
  }

  /** Abre a campainha. Se não abrir ou cair, as consultas dão conta sozinhas. */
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
      if (!signal.aborted) log('sala', `campainha caiu depois de ${Math.round((Date.now() - since) / 1000)} s`);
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
        await sleep(e.code === 'devagar' ? 5000 : Math.min(5000, 400 * 2 ** failures), signal);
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
      // O servidor reiniciou e refez a sala: a contagem de recados recomeça.
      log('sala', 'o servidor reiniciou e a sala foi refeita');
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
    log('sala', on ? 'voltou a falar com o servidor' : 'sem resposta do servidor');
    this.dispatchEvent(new CustomEvent('online', { detail: on }));
  }

  #end(code) {
    log('sala', `encerrada: ${code}`);
    this.#stop();
    this.dispatchEvent(new CustomEvent('ended', { detail: code }));
  }
}
