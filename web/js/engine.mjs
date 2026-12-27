// Transmitir a tela: liga a sala ao motor, que roda ao lado do aplicativo (app/engine.mjs).
// No navegador não existe motor, e `available` é falso.

import { log } from './log.mjs';
import { capQuality, load } from './settings.mjs';
import { store } from './ui/dom.mjs';
import { Watcher } from './watcher.mjs';

const bridge = globalThis.ghostseat;
/** O nome da prévia no motor (motor/internal/send/hub.go). */
const ME = 'eu';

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
    /** A pessoa está escolhendo outra tela ou janela, com a atual no ar. */
    this.changing = false;
    this.kbps = 0;
    this.preview = null;
    this.previewSafe = false;
    /** A escolhida pela pessoa. A que está no ar pode ser menor (`info`), se faltar recurso. */
    this.quality = '';
    this.fps = -1;
    this.usage = null;
    this.settling = false;
    /** Quem está assistindo agora: id -> números do envio. */
    this.viewers = new Map();
  }

  /** A lista de janelas do sistema está aberta. */
  get picking() {
    return this.source !== 'test' && !bridge.ownPicker;
  }

  #asking = 0;

  /** Uma pergunta ao motor fora de uma transmissão. Ele abre se preciso e fecha depois da última. */
  async #ask(op, ms, extra) {
    this.#asking++;
    try {
      await bridge.engine.start();
      return await new Promise((resolve) => {
        const off = bridge.engine.listen((m) => (m.ev === op || m.ev === 'exit') && (clearTimeout(timer), off(), resolve(m)));
        const timer = setTimeout(() => (off(), resolve({})), ms);
        bridge.engine.send({ op, ...extra });
      });
    } finally {
      this.#asking--;
      if (!this.#asking && (this.status === 'idle' || this.status === 'error')) bridge.engine.stop();
    }
  }

  /**
   * O teste rápido deste computador: a maior qualidade que ele sustenta. Roda uma vez por versão, sem
   * mostrar nada, e o resultado fica guardado.
   */
  async best() {
    const saved = store.get('teste');
    if (saved?.version === bridge.version) return saved.best;
    if (this.status !== 'idle' && this.status !== 'error') return null;
    const result = await this.#ask('bench', 20_000);
    if (result.best) store.set('teste', { version: bridge.version, best: result.best });
    return result.best ?? null;
  }

  /** Os navegadores que estão com o microfone em uso agora, pelo nome. O som deles fica de fora. */
  async callers() {
    const { sound } = await this.#ask('sounds', 4000);
    return (sound?.out ?? []).filter((a) => a.reason === 'navegador-em-chamada').map((a) => a.name);
  }

  /** Pede ao sistema para pôr a janela por cima das outras, perto do Discord (motor/internal/floating). */
  async float(want) {
    return (await this.#ask('float', 8000, { float: want }).catch(() => ({}))).float ?? { done: false };
  }

  async start({ source, quality, audio, calls, window, monitor, title }) {
    if (this.status === 'live' || this.status === 'starting') return;
    this.source = source;
    const limits = load();
    this.quality = quality ?? '';
    this.allowCalls = !!calls;
    if (source === 'screen') bridge.protect(true);
    this.#set('starting');
    this.#off = bridge.engine.listen((m) => this.#onEngine(m));
    try {
      await bridge.engine.start();
      if (this.status === 'starting') {
        bridge.engine.send({
          op: 'start', source, audio, allow: this.allowCalls, window, monitor, title, ice: this.#session.ice,
          quality: source === 'test' ? undefined : capQuality(quality, limits.maxSend),
          software: !limits.gpu, cores: limits.cores, upload: Math.round(limits.uploadMbps * 1000),
        });
      }
    } catch {
      this.#finish('motor');
    }
  }

  /** Troca a tela ou janela sem reconectar ninguém. A atual segue no ar até a nova estar pronta. */
  change({ source, quality, audio, calls, window, monitor, title }) {
    if (this.status !== 'live' || this.changing || this.source === 'test') return;
    this.changing = { source, quality, calls: !!calls };
    bridge.protect(source === 'screen' || this.source === 'screen');
    bridge.engine.send({ op: 'source', source, audio, allow: !!calls, window, monitor, title });
    this.dispatchEvent(new CustomEvent('stats'));
  }

  #changed(m) {
    const next = this.changing;
    this.changing = false;
    if (!next) return;
    if (m.error) {
      bridge.protect(this.source === 'screen');
      log('transmitir', `não trocou: ${m.error}`);
      this.dispatchEvent(new CustomEvent('stats'));
      // Fechar a lista de janelas é desistir, não é um erro.
      if (m.error !== 'cancelado') this.dispatchEvent(new CustomEvent('kept', { detail: m.error }));
      return;
    }
    this.source = next.source;
    this.allowCalls = next.calls;
    this.info = this.first = m.info;
    this.label = m.label ?? '';
    this.hidden = false;
    this.previewSafe = m.preview === true;
    bridge.protect(this.source === 'screen');
    this.#settle();
    log('transmitir', `trocou para ${this.source}, ${m.info.w}x${m.info.h}@${m.info.fps}`);
    this.#tell();
    this.dispatchEvent(new CustomEvent('stats'));
    if (next.quality && next.quality !== this.quality) {
      this.quality = next.quality;
      this.tune({ quality: capQuality(next.quality, load().maxSend), upload: Math.round(load().uploadMbps * 1000) });
    }
  }

  /** Muda a qualidade ou o limite de envio sem reconectar ninguém. */
  tune({ quality, upload }) {
    if (this.status !== 'live' || this.source === 'test') return;
    this.#settle();
    bridge.engine.send({ op: 'tune', quality, upload });
  }

  /** Logo depois de começar ou de trocar, os quadros por segundo ainda não dizem nada. */
  #settle() {
    this.settling = true;
    clearTimeout(this.settleTimer);
    this.settleTimer = setTimeout(() => (this.settling = false), 5000);
  }

  /** Mostra a própria transmissão, sem som. É o mesmo vídeo que os outros recebem, sem sair do PC. */
  openPreview() {
    if (this.status !== 'live' || !this.previewSafe) return null;
    this.closePreview();
    const local = {
      ice: [],
      send: (_to, type, _media, call, data) => {
        if (type === 'watch') bridge.engine.send({ op: 'offer', peer: ME, call, sdp: data.sdp });
        else if (type === 'candidates') for (const candidate of data) bridge.engine.send({ op: 'candidate', peer: ME, call, candidate });
        else if (type === 'unwatch') bridge.engine.send({ op: 'drop', peer: ME, call });
      },
    };
    this.preview = new Watcher(local, ME, { audio: false });
    this.preview.start();
    return this.preview;
  }

  closePreview() {
    this.preview?.stop();
    this.preview = null;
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
    if (m.peer === ME) {
      if (m.ev === 'answer') this.preview?.receive({ from: ME, type: 'answer', media: 'screen', call: m.call, data: { sdp: m.sdp } });
      else if (m.ev === 'candidate') this.preview?.receive({ from: ME, type: 'candidates', media: 'screen', call: m.call, data: [m.candidate] });
    } else if (m.ev === 'started') {
      this.info = this.first = m.info;
      this.previewSafe = m.preview === true;
      this.#settle();
      this.label = m.label ?? '';
      this.#set('live');
      this.#tell();
    } else if (m.ev === 'changed') {
      this.info = m.info;
      log('transmitir', `agora ${m.info.w}x${m.info.h}@${m.info.fps}, ${m.info.encoder}`);
      this.#tell();
      this.dispatchEvent(new CustomEvent('stats'));
    } else if (m.ev === 'source') {
      this.#changed(m);
    } else if (m.ev === 'sound') {
      // Sem som, o motor não manda as listas.
      this.sound = { ok: m.sound.ok, in: m.sound.in ?? [], out: m.sound.out ?? [] };
      log('som', this.sound.ok ? `dentro: ${this.sound.in.map((a) => a.name).join(', ') || 'nada'}; fora: ${this.sound.out.map((a) => `${a.name} (${a.reason})`).join(', ') || 'nada'}` : 'sem som');
      this.dispatchEvent(new CustomEvent('stats'));
    } else if (m.ev === 'hidden') {
      this.hidden = m.hidden;
      this.dispatchEvent(new CustomEvent('stats'));
    } else if (m.ev === 'answer') {
      this.#session.send(m.peer, 'answer', 'screen', m.call, { sdp: m.sdp });
    } else if (m.ev === 'candidate') {
      this.#later(m);
    } else if (m.ev === 'state') {
      log(`enviar ${m.peer.slice(0, 4)}`, `${m.state}${m.afterMs ? ` em ${m.afterMs} ms` : ''}${m.path ? `, ${m.path.local}/${m.path.remote}${m.path.ipv6 ? ' IPv6' : ''}` : ''}`);
      if (m.state === 'connected') this.viewers.set(m.peer, { after: m.afterMs, path: m.path });
      else if (m.state !== 'lost') this.viewers.delete(m.peer);
      this.dispatchEvent(new CustomEvent('stats'));
    } else if (m.ev === 'stats') {
      this.kbps = m.kbps ?? 0;
      this.fps = m.fps ?? -1;
      this.usage = m.usage;
      for (const p of m.peers ?? []) if (this.viewers.has(p.peer)) this.viewers.set(p.peer, { ...this.viewers.get(p.peer), ...p });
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

  #tell() {
    const { w, h, fps, audio } = this.info;
    this.#session.setState({ screen: { w, h, fps, audio, kind: this.source } });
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
    this.closePreview();
    this.#off?.();
    this.#off = null;
    this.viewers.clear();
    this.info = null;
    this.sound = null;
    this.hidden = false;
    this.allowCalls = false;
    this.changing = false;
    this.kbps = 0;
    this.fps = -1;
    this.usage = null;
    clearTimeout(this.settleTimer);
    bridge.protect(false);
    bridge.engine.stop();
    this.#session.setState({ screen: null });
    this.#set(error ? 'error' : 'idle', error);
  }

  #set(status, error = '') {
    this.status = status;
    this.error = error;
    log('transmitir', `${status}${error ? ` (${error})` : ''}${status === 'live' ? `: ${this.source}, ${this.info.w}x${this.info.h}@${this.info.fps}, ${this.info.encoder}${this.info.hardware ? '' : ' (processador)'}` : ''}`);
    this.dispatchEvent(new CustomEvent('status'));
  }
}
