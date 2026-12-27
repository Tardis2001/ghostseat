// Transmitir a tela: liga a sala ao motor, que roda ao lado do aplicativo (app/engine.mjs).
// No navegador não existe motor, e `available` é falso.

const bridge = globalThis.ghostseat;

/** Eventos: `status` (idle, starting, live, error) e `stats`. */
export class ScreenPublisher extends EventTarget {
  #session;
  #off = null;
  #candidates = new Map();

  static available = !!bridge;

  constructor(session) {
    super();
    this.#session = session;
    this.status = 'idle';
    this.error = '';
    this.info = null;
    this.source = '';
    this.label = '';
    /** O que entra no som e o que ficou de fora. */
    this.sound = null;
    this.hidden = false;
    this.allowCalls = false;
    this.kbps = 0;
    /** Este sistema já sabe capturar a tela? */
    this.canCapture = bridge.canCapture;
    /** Quem está assistindo agora: id -> números do envio. */
    this.viewers = new Map();
  }

  /** A lista de janelas do sistema está aberta. */
  get picking() {
    return this.source !== 'test' && this.canCapture;
  }

  async start({ source, quality, audio }) {
    if (this.status === 'live' || this.status === 'starting') return;
    this.source = source;
    this.#set('starting');
    this.#off = bridge.engine.listen((m) => this.#onEngine(m));
    try {
      await bridge.engine.start();
      if (this.status === 'starting') bridge.engine.send({ op: 'start', source, quality, audio, ice: this.#session.ice });
    } catch {
      this.#finish('motor');
    }
  }

  setAllowCalls(on) {
    this.allowCalls = on;
    bridge.engine.send({ op: 'calls', allow: on });
    this.dispatchEvent(new CustomEvent('stats'));
  }

  stop() {
    if (this.status === 'idle' || this.status === 'error') return;
    this.#finish('');
  }

  /** Recado de alguém que quer assistir. */
  receive(msg) {
    if (msg.media !== 'screen') return;
    if (msg.type === 'watch') {
      if (this.status === 'live') bridge.engine.send({ op: 'offer', peer: msg.from, call: msg.call, sdp: msg.data?.sdp ?? '' });
      else this.#session.send(msg.from, 'refuse', 'screen', msg.call);
    } else if (this.status === 'live' && msg.type === 'candidates' && Array.isArray(msg.data)) {
      for (const candidate of msg.data) bridge.engine.send({ op: 'candidate', peer: msg.from, call: msg.call, candidate });
    } else if (this.status === 'live' && msg.type === 'unwatch') {
      bridge.engine.send({ op: 'drop', peer: msg.from, call: msg.call });
    }
  }

  /** Quem saiu da sala deixa de receber. */
  keepOnly(ids) {
    for (const id of this.viewers.keys()) if (!ids.has(id)) bridge.engine.send({ op: 'drop', peer: id });
  }

  #onEngine(m) {
    if (m.ev === 'started') {
      this.info = m.info;
      this.label = m.label ?? '';
      this.#set('live');
      this.#session.setState({ screen: { w: m.info.w, h: m.info.h, fps: m.info.fps, audio: m.info.audio, kind: this.source } });
    } else if (m.ev === 'sound') {
      this.sound = m.sound;
      this.dispatchEvent(new CustomEvent('stats'));
    } else if (m.ev === 'hidden') {
      this.hidden = m.hidden;
      this.dispatchEvent(new CustomEvent('stats'));
    } else if (m.ev === 'answer') {
      this.#session.send(m.peer, 'answer', 'screen', m.call, { sdp: m.sdp });
    } else if (m.ev === 'candidate') {
      this.#later(m);
    } else if (m.ev === 'state') {
      if (m.state === 'connected') this.viewers.set(m.peer, { after: m.afterMs, path: m.path });
      else if (m.state !== 'lost') this.viewers.delete(m.peer);
      this.dispatchEvent(new CustomEvent('stats'));
    } else if (m.ev === 'stats') {
      this.kbps = m.kbps ?? 0;
      for (const p of m.peers) if (this.viewers.has(p.peer)) this.viewers.set(p.peer, { ...this.viewers.get(p.peer), ...p });
      this.dispatchEvent(new CustomEvent('stats'));
    } else if (m.ev === 'stopped') {
      this.#finish(m.error ?? '');
    } else if (m.ev === 'error' && m.state === 'start') {
      // Fechar a lista de janelas é desistir, não é um erro.
      this.#finish(m.error === 'cancelado' ? '' : m.error);
    } else if (m.ev === 'exit') {
      this.#finish('motor');
    }
  }

  /** Junta os endereços que saem quase juntos num recado só. */
  #later(m) {
    const key = `${m.peer} ${m.call}`;
    const list = this.#candidates.get(key);
    if (list) return void list.push(m.candidate);
    this.#candidates.set(key, [m.candidate]);
    setTimeout(() => {
      this.#session.send(m.peer, 'candidates', 'screen', m.call, this.#candidates.get(key));
      this.#candidates.delete(key);
    }, 100);
  }

  #finish(error) {
    this.#off?.();
    this.#off = null;
    this.viewers.clear();
    this.info = null;
    this.sound = null;
    this.hidden = false;
    this.allowCalls = false;
    this.kbps = 0;
    bridge.engine.stop();
    this.#session.setState({ screen: null });
    this.#set(error ? 'error' : 'idle', error);
  }

  #set(status, error = '') {
    this.status = status;
    this.error = error;
    this.dispatchEvent(new CustomEvent('status'));
  }
}
