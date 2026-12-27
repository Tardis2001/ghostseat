// A presença na sala: quem está, o que cada um transmite e os recados entre as pessoas.
// É o único módulo que sabe falar com o ponto de encontro. Trocar a forma de falar, ou pôr um
// repassador no meio, muda só aqui.

export class ServerError extends Error {
  constructor(code, status) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

/** Respostas que encerram a sala para esta pessoa. As outras são passageiras. */
const FINAL = new Set(['removido', 'sala_acabou', 'comprovante_invalido', 'sala_cheia']);

const HOLD_MS = 25_000;
/** Sem a espera longa: rápido enquanto alguém conecta, devagar depois. */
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
  #hold;
  #ack = 0;
  #n = Date.now();
  #outbox = [];
  #state = { screen: null, camera: false };
  #running = null;
  #nap = null;
  #holding = false;
  #fastUntil = 0;

  constructor(base, welcome) {
    super();
    this.#base = base;
    this.room = welcome.room;
    this.me = welcome.me;
    this.ice = welcome.ice;
    this.members = welcome.members;
    this.online = true;
    this.#token = welcome.token;
    this.#boot = welcome.boot;
    this.#rev = welcome.rev;
    this.#hold = Math.min(HOLD_MS, welcome.hold ?? 0);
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
  }

  #hurry() {
    this.#fastUntil = Date.now() + FAST_FOR_MS;
  }

  /** Há algo novo para mandar: não espera a próxima consulta. */
  #wake() {
    if (this.#holding) this.#push();
    else this.#nap?.abort();
  }

  /** Manda por fora, porque a consulta principal está esperando novidade. */
  #pushing = false;
  async #push() {
    if (this.#pushing) return;
    this.#pushing = true;
    try {
      let again = true;
      while (again && this.#running) {
        const state = this.#state;
        const send = this.#outbox.slice(0, 60);
        await call(this.#base, 'sync', { token: this.#token, state, send, sendOnly: true }, { signal: this.#running.signal });
        this.#outbox = this.#outbox.filter((m) => !send.includes(m));
        again = this.#outbox.length > 0 || state !== this.#state;
      }
    } catch {
      // A consulta principal manda de novo; repetido, o servidor ignora.
    } finally {
      this.#pushing = false;
    }
  }

  async #loop(signal) {
    let failures = 0;
    while (!signal.aborted) {
      const send = this.#outbox.slice(0, 60);
      const wait = send.length || failures ? 0 : this.#hold;
      try {
        this.#holding = wait > 0;
        const r = await call(
          this.#base,
          'sync',
          { token: this.#token, boot: this.#boot, rev: this.#rev, ack: this.#ack, state: this.#state, send, wait },
          { signal, timeout: wait + 12_000 },
        );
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
      } finally {
        this.#holding = false;
      }
      if (this.#hold > 0 || this.#outbox.length) continue;
      this.#nap = new AbortController();
      await sleep(Date.now() < this.#fastUntil ? FAST_MS : SLOW_MS, AbortSignal.any([signal, this.#nap.signal]));
      this.#nap = null;
    }
  }

  #take(r) {
    if (r.boot !== this.#boot) {
      // O servidor reiniciou e refez a sala: a contagem de recados recomeça.
      this.#boot = r.boot;
      this.#ack = 0;
    }
    if (r.token) this.#token = r.token;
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
    this.dispatchEvent(new CustomEvent('online', { detail: on }));
  }

  #end(code) {
    this.#stop();
    this.dispatchEvent(new CustomEvent('ended', { detail: code }));
  }
}
