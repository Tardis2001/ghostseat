// Os quadros da sala: uma pessoa, a transmissão de alguém, ou a minha.
import { Watcher } from '../watcher.mjs';
import { h, store } from './dom.mjs';
import { icon } from './icons.mjs';

const initial = (name) => ([...name][0] ?? '?').toLocaleUpperCase('pt-BR');
const color = (m) => `var(--pessoa-${m.color})`;
export const quality = (s) => (s?.h ? `${s.h}p ${s.fps}` : '');

class Tile {
  constructor(key, kind, onPick) {
    this.key = key;
    this.label = h('div.nome');
    this.marks = h('div.marcas');
    this.middle = h('div.meio');
    this.el = h(`section.quadro.${kind}`, {
      tabIndex: 0,
      role: 'button',
      onclick: (e) => !e.target.closest('button, input, .volume') && onPick(this),
      onkeydown: (e) => {
        if (e.target !== this.el || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        onPick(this);
      },
    });
  }

  named(text, ...more) {
    this.label.replaceChildren(...more.filter(Boolean), h('span', {}, text));
    this.el.setAttribute('aria-label', this.describe(text));
  }

  describe(text) {
    return text;
  }

  close() {}
}

/** Uma pessoa: a inicial dela num círculo. */
export class PersonTile extends Tile {
  constructor(key, { onPick, onRemove }) {
    super(key, 'pessoa', onPick);
    this.ball = h('span.bola', { 'aria-hidden': 'true' });
    this.remove = h('button.redondo', { type: 'button', onclick: () => onRemove(this.member) }, icon('user-x', 16));
    this.el.append(this.ball, this.label, this.marks);
  }

  update(member, { me, owner }) {
    this.member = member;
    this.el.style.setProperty('--cor', color(member));
    this.ball.style.background = color(member);
    this.ball.textContent = initial(member.name);
    this.el.classList.toggle('ausente', member.away);
    const web = member.client === 'web' && icon('globe', 14);
    if (web) {
      web.removeAttribute('aria-hidden');
      web.setAttribute('role', 'img');
      web.setAttribute('aria-label', 'pelo navegador');
    }
    const lost = member.away && icon('wifi-off', 14);
    this.named(member.id === me ? `${member.name} (você)` : member.name, lost, web);
    this.remove.title = `Tirar ${member.name} da sala`;
    this.remove.setAttribute('aria-label', this.remove.title);
    this.marks.replaceChildren(...[member.screen && h('span.selo', {}, 'Transmitindo'), owner && member.id !== me && this.remove].filter(Boolean));
  }
}

/** A minha transmissão, para quem está transmitindo, com a prévia do que os outros veem. */
export class MineTile extends Tile {
  constructor(key, { onPick }) {
    super(key, 'minha', onPick);
    this.video = h('video', { autoplay: true, playsInline: true, muted: true });
    this.wanted = store.get('previa') ?? true;
    this.eye = h('button.redondo', { type: 'button', onclick: () => {
      this.wanted = !this.wanted;
      store.set('previa', this.wanted);
      this.refresh();
    } });
    this.el.append(this.video, this.middle, this.label, this.marks);
    // Com a janela escondida ou minimizada, a prévia não gasta nada.
    this.onVisible = () => this.refresh();
    document.addEventListener('visibilitychange', this.onVisible);
  }

  update(publisher) {
    this.publisher = publisher;
    this.refresh();
  }

  refresh() {
    const p = this.publisher;
    if (!p) return;
    this.named('Sua transmissão');
    if (p.status === 'starting') {
      this.marks.replaceChildren();
      this.middle.replaceChildren(h('div.giro'), h('strong', {}, p.picking ? 'Escolha na janela do sistema' : 'Começando…'));
      return;
    }
    const show = this.wanted && p.previewSafe && !document.hidden && p.status === 'live';
    if (show && !p.preview) {
      const w = p.openPreview();
      this.video.srcObject = w.stream;
      w.addEventListener('status', () => this.refresh());
      this.video.play().catch(() => {});
    } else if (!show && p.preview) {
      this.video.srcObject = null;
      p.closePreview();
    }
    const seen = p.preview?.status === 'live' && !p.hidden;
    this.el.classList.toggle('vivo', seen);
    this.eye.replaceChildren(icon(this.wanted ? 'eye' : 'eye-off', 16));
    this.eye.title = this.wanted ? 'Esconder a prévia' : 'Mostrar a prévia';
    this.eye.setAttribute('aria-label', this.eye.title);
    this.marks.replaceChildren(...[p.previewSafe && this.eye, h('span.medida', {}, quality(p.info)), h('span.selo', {}, 'Transmitindo')].filter(Boolean));
    const n = p.viewers.size;
    this.middle.replaceChildren(...(seen ? [] : [
      icon('monitor-up', 40),
      h('strong', {}, p.label || (p.source === 'window' ? 'Uma janela' : 'A tela inteira')),
      h('span', {}, p.hidden ? 'A janela está minimizada: quem assiste vê uma tela preta.' : n === 1 ? '1 pessoa assistindo' : `${n} pessoas assistindo`),
      !p.previewSafe && h('span', {}, 'Sem prévia da tela inteira neste sistema, para não virar um espelho dentro do outro.'),
    ].filter(Boolean)));
  }

  close() {
    document.removeEventListener('visibilitychange', this.onVisible);
    this.publisher?.closePreview();
    this.video.srcObject = null;
  }
}

/** A transmissão de outra pessoa. A conexão com ela só existe enquanto o quadro está aberto. */
export class StreamTile extends Tile {
  constructor(key, session, member, { onPick }) {
    super(key, 'tela', onPick);
    this.session = session;
    this.member = member;
    this.level = 1;
    this.muted = false;
    this.blocked = false;
    this.video = h('video', { autoplay: true, playsInline: true });
    this.mute = h('button.redondo', { type: 'button', onclick: () => this.setVolume(this.level, !this.muted) });
    this.slider = h('input', { type: 'range', min: 0, max: 100, 'aria-label': 'Volume', oninput: () => this.setVolume(this.slider.value / 100, false) });
    this.volume = h('div.volume', {}, this.slider, this.mute);
    this.el.append(this.video, this.middle, this.label, this.marks, this.volume);
    this.setVolume(1, false);
    this.open();
  }

  describe(text) {
    return `Transmissão de ${text}`;
  }

  update(member) {
    this.member = member;
    this.named(member.name, icon('monitor', 14));
    this.marks.replaceChildren(h('span.medida', {}, quality(member.screen)), h('span.selo', {}, 'Transmitindo'));
    this.volume.hidden = !member.screen?.audio;
  }

  setVolume(level, muted) {
    if (level === 0) muted = true;
    else this.level = level;
    this.muted = muted;
    this.blocked = false;
    this.video.volume = this.level;
    this.video.muted = muted;
    this.slider.value = muted ? 0 : Math.round(this.level * 100);
    this.volume.classList.toggle('mudo', muted);
    this.mute.replaceChildren(icon(muted ? 'volume-x' : this.level < 0.5 ? 'volume-1' : 'volume-2', 18));
    this.mute.setAttribute('aria-label', muted ? 'Ligar o som' : 'Silenciar');
    this.mute.title = this.mute.getAttribute('aria-label');
  }

  open() {
    this.watcher = new Watcher(this.session, this.member.id);
    this.video.srcObject = this.watcher.stream;
    this.watcher.addEventListener('status', () => this.render());
    this.video.play().catch((e) => {
      if (e.name !== 'NotAllowedError') return;
      // Sem um clique antes, o navegador só deixa tocar sem som.
      this.blocked = true;
      this.video.muted = true;
      this.video.play().catch(() => {});
      this.render();
    });
    this.timer = setInterval(() => this.measure(), 1000);
    this.render();
    this.watcher.start().catch((e) => console.warn('assistir:', e));
  }

  render() {
    const w = this.watcher;
    if (!w) return;
    this.el.classList.toggle('vivo', w.status === 'live' || w.status === 'lost');
    const retry = h('button.botao', { type: 'button', onclick: () => w.start() }, 'Tentar de novo');
    const content = {
      connecting: () => [h('div.giro'), h('span', { role: 'status' }, 'Conectando…')],
      lost: () => [h('div.giro'), h('strong', { role: 'status' }, 'A conexão caiu. Voltando…')],
      slow: () => [h('strong', { role: 'alert' }, w.reason === 'rede'
        ? `A rede de ${this.member.name} ou a sua não permitiu a conexão direta.`
        : `${this.member.name} não respondeu.`), h('span', {}, w.reason === 'rede' ? 'Se um de vocês usa VPN, desligue e tente de novo.' : 'Pode estar sem internet.'), retry],
      live: () => (this.blocked ? [h('button.botao.principal', { type: 'button', onclick: () => (this.setVolume(this.level, false), this.render()) }, icon('volume-2', 18), 'Ligar o som')] : []),
      closed: () => [],
    }[w.status];
    this.middle.replaceChildren(...content());
  }

  /** Números para o resultado do teste. */
  async measure() {
    const s = await this.watcher?.stats();
    if (!s?.video || !this.last?.video) return void (this.last = s);
    const sec = (s.at - this.last.at) / 1000;
    const d = (k) => (s.video[k] ?? 0) - (this.last.video[k] ?? 0);
    const frames = d('jitterBufferEmittedCount');
    this.watcher.numbers = {
      took: this.watcher.took,
      path: s.path,
      rtt: s.rttMs,
      fps: Math.round(d('framesDecoded') / sec),
      mbps: ((d('bytesReceived') * 8) / sec / 1e6).toFixed(1),
      buffer: frames ? Math.round((d('jitterBufferDelay') / frames) * 1000) : 0,
      lost: s.video.packetsLost ?? 0,
      size: `${s.video.frameWidth ?? 0}x${s.video.frameHeight ?? 0}`,
    };
    this.last = s;
  }

  close(tell = true) {
    clearInterval(this.timer);
    this.watcher?.stop({ tell });
    this.watcher = null;
    this.video.srcObject = null;
  }
}
