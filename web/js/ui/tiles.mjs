// The tiles of the room: a person, someone's stream, or mine.
import { log } from '../log.mjs';
import { Watcher } from '../watcher.mjs';
import { copyLogButton } from './copylog.mjs';
import { below, label as qualityName, watchPick } from '../settings.mjs';
import { fill, h, store, toast } from './dom.mjs';
import { icon, setIcon } from './icons.mjs';
import { received, sent, statsBox } from './stats.mjs';
import { audience } from './text.mjs';
import { locale, tr } from '../i18n.mjs';

const initial = (name) => ([...name][0] ?? '?').toLocaleUpperCase(locale);
const color = (m) => `var(--person-${m.color})`;
export const quality = (s) => (s?.h ? `${s.h}p ${s.fps} FPS` : '');

const SPOKEN = { globe: tr`no navegador`, 'wifi-off': tr`sem conexão` };
function labelled(name) {
  const el = icon(name, 14);
  if (SPOKEN[name]) {
    el.removeAttribute('aria-hidden');
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', SPOKEN[name]);
  }
  return el;
}

const removeButton = (onclick) => h('button.round.danger', { type: 'button', onclick }, icon('user-x', 16));
function nameRemove(button, member) {
  button.title = tr`Remover ${member.name} da sala`;
  button.setAttribute('aria-label', button.title);
}

const onControl = (e, tile) => {
  const path = e.composedPath();
  return path.slice(0, path.indexOf(tile)).some((n) => n.matches?.('button, input, .volume, .menu'));
};

/** How many are watching a stream and, with the mouse on it or a click, who they are. */
function viewersChip() {
  const count = h('span');
  const names = h('span.bubble.names', { role: 'tooltip' });
  const el = h('button.viewers', { type: 'button' }, icon('users', 14), count, names);
  return { el, set(people) {
    const n = people.length;
    if (count.textContent !== String(n)) count.textContent = n;
    fill(names, people, () => (n ? people.map((name) => h('span', {}, name)) : tr`Ninguém está assistindo`));
    const label = n ? `${audience(n)}: ${people.join(', ')}` : tr`Ninguém está assistindo`;
    if (el.getAttribute('aria-label') !== label) el.setAttribute('aria-label', label);
  } };
}

/**
 * The gear of a stream, with the qualities to watch it in. The list opens above everything, also in full screen.
 * `now` says what is being streamed and what is asked for, and `pick` gets the choice: a quality, or 'normal' for the one
 * of the stream.
 */
function qualityMenu({ now, pick }) {
  const list = h('div.menu', { role: 'menu', popover: 'auto', 'aria-label': tr`Qualidade ao assistir` });
  const button = h('button.round', { type: 'button', title: tr`Qualidade`, 'aria-label': tr`Qualidade`, 'aria-haspopup': 'menu' }, icon('settings', 18));
  if (!list.showPopover) return { el: null, list: null, closed: () => false }; // Old browsers: only the settings.
  button.popoverTargetElement = list;
  const item = (value, chosen, name, note) => h('button', { type: 'button', role: 'menuitemradio', 'aria-checked': String(value === chosen), onclick: () => (pick(value), list.hidePopover()) }, icon('check', 16), h('span', {}, name), note && h('small', {}, note));
  let closedAt = -Infinity;
  list.addEventListener('beforetoggle', (e) => {
    if (e.newState !== 'open') return void (closedAt = performance.now());
    const { screen, asked } = now();
    const lower = below(screen);
    const chosen = lower.includes(asked) ? asked : 'normal';
    list.replaceChildren(h('strong', {}, tr`Qualidade`), item('normal', chosen, quality(screen) || tr`Original`, tr`original`), // english-ok
      ...lower.map((q) => item(q, chosen, qualityName(q))));
    // On the side of the button with more room.
    const at = button.getBoundingClientRect();
    const down = at.top + at.bottom < innerHeight;
    const room = (down ? innerHeight - at.bottom : at.top) - 14;
    Object.assign(list.style, { right: `${Math.max(8, innerWidth - at.right)}px`, top: down ? `${at.bottom + 6}px` : 'auto', bottom: down ? 'auto' : `${innerHeight - at.top + 6}px`, maxHeight: `${room}px` });
  });
  list.addEventListener('toggle', (e) => e.newState === 'open' && list.querySelector('[aria-checked=true]')?.focus());
  list.addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const all = [...list.querySelectorAll('button')];
    all.at((all.indexOf(document.activeElement) + step) % all.length).focus();
  });
  addEventListener('resize', () => list.isConnected && list.matches(':popover-open') && list.hidePopover());
  /** A click outside only closes the list: it does not also enlarge the tile behind it. */
  return { el: button, list, closed: () => performance.now() - closedAt < 400 };
}

class Tile {
  constructor(key, kind, { onPick }) {
    this.key = key;
    this.label = h('div.name');
    this.marks = h('div.marks');
    this.middle = h('div.middle');
    this.el = h(`section.tile.${kind}`, {
      tabIndex: 0,
      role: 'button',
      // The path of the click, not the target: the clicked button may already have changed when it gets here.
      // Every click counts, also in the middle of the animation of the one before.
      onclick: (e) => !onControl(e, this.el) && !this.gear?.closed() && onPick(this),
      onkeydown: (e) => {
        if (e.target !== this.el || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        onPick(this);
      },
    });
  }

  named(text, ...icons) {
    const names = icons.filter(Boolean);
    fill(this.label, [text, names], () => [...names.map((n) => labelled(n)), h('span', {}, text)]);
    if (this.el.getAttribute('aria-label') !== this.describe(text)) this.el.setAttribute('aria-label', this.describe(text));
  }

  describe(text) {
    return text;
  }

  close() {}
}

/** A person: their initial in a circle, or the camera when it is on. */
export class PersonTile extends Tile {
  constructor(key, session, { onPick, onRemove }) {
    super(key, 'person', { onPick });
    this.session = session;
    this.ball = h('span.ball', { 'aria-hidden': 'true' });
    this.video = h('video', { autoplay: true, playsInline: true, muted: true });
    this.remove = removeButton(() => onRemove(this.member));
    this.el.append(this.ball, this.video, this.label, this.marks);
  }

  /** Turns the picture on or off with the person's camera. Their own comes directly, without a round trip. */
  camera(mine) {
    if (mine) {
      if (this.video.srcObject !== mine.stream) this.video.srcObject = mine.stream;
      this.el.classList.toggle('live', mine.on);
      return;
    }
    if (!this.member.camera) return this.close();
    if (this.watcher) return;
    this.watcher = new Watcher(this.session, this.member.id, { media: 'camera', audio: false });
    this.video.srcObject = this.watcher.stream;
    this.watcher.addEventListener('status', () => this.watcher && this.el.classList.toggle('live', this.watcher.status === 'live'));
    this.watcher.start().catch((e) => log('camera', e.message));
    this.video.play().catch(() => {});
  }

  close(tell = true) {
    this.watcher?.stop({ tell });
    this.watcher = null;
    this.video.srcObject = null;
    this.el.classList.remove('live');
  }

  update(member, { me, owner }) {
    this.member = member;
    this.el.style.setProperty('--color', color(member));
    this.ball.style.background = color(member);
    this.ball.textContent = initial(member.name);
    this.el.classList.toggle('away', member.away);
    this.el.classList.toggle('me', member.id === me);
    this.named(member.id === me ? tr`${member.name} (você)` : member.name, member.away && 'wifi-off', member.client === 'web' && 'globe');
    nameRemove(this.remove, member);
    const removable = owner && member.id !== me;
    fill(this.marks, removable, () => [removable && this.remove]);
  }
}

/** My stream, for whoever is streaming, with the preview of what the others see. */
export class MineTile extends Tile {
  constructor(key, on) {
    super(key, 'mine', on);
    this.video = h('video', { autoplay: true, playsInline: true, muted: true });
    this.audience = viewersChip();
    this.wanted = store.get('preview') ?? true;
    this.eye = h('button.round', { type: 'button', onclick: () => {
      this.wanted = !this.wanted;
      store.set('preview', this.wanted);
      this.refresh();
    } });
    this.stats = statsBox();
    this.el.append(this.video, this.middle, this.stats.el, this.label, this.marks);
    // Minimised or entirely behind another window, the preview costs nothing.
    this.onVisible = () => this.refresh();
    document.addEventListener('visibilitychange', this.onVisible);
  }

  update(publisher, name) {
    this.publisher = publisher;
    this.name = name ?? this.name;
    this.refresh();
    this.stats.show(publisher.status === 'live' ? sent(publisher, this.nameOf ?? (() => tr`Espectador`)) : []);
  }

  describe() {
    return tr`Sua transmissão`;
  }

  refresh() {
    const p = this.publisher;
    if (!p) return;
    this.named(tr`${this.name} (você)`, 'monitor');
    if (p.status === 'starting') {
      fill(this.marks, null, () => []);
      fill(this.middle, ['starting', p.picking], () => [h('div.spinner'), h('strong', {}, p.picking ? tr`Escolha o que transmitir na janela do sistema` : tr`Iniciando…`)]);
      return;
    }
    const show = this.wanted && !document.hidden && !p.covered && p.status === 'live';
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
    this.el.classList.toggle('live', seen);
    setIcon(this.eye, this.wanted ? 'eye' : 'eye-off', this.wanted ? tr`Ocultar prévia` : tr`Mostrar prévia`, 18);
    this.eye.title = this.eye.getAttribute('aria-label');
    fill(this.marks, quality(p.info), () => [this.audience.el, this.eye, h('span.quality', {}, quality(p.info)), h('span.badge', {}, tr`Transmitindo`)]);
    const n = p.viewers.size;
    fill(this.middle, seen ? null : [p.label, p.source, p.hidden, n], () => (seen ? [] : [
      icon('monitor-up', 40),
      h('strong', {}, p.label || (p.source === 'window' ? tr`Janela` : tr`Tela inteira`)),
      h('span', {}, p.hidden ? tr`Janela minimizada. Os espectadores veem uma tela preta.` : audience(n)),
    ]));
  }

  close() {
    document.removeEventListener('visibilitychange', this.onVisible);
    this.publisher?.closePreview();
    this.video.srcObject = null;
  }
}

/** Someone else's stream. The connection with them only exists while the tile is open. */
export class StreamTile extends Tile {
  constructor(key, session, member, on) {
    super(key, 'stream', on);
    this.remove = removeButton(() => on.onRemove(this.member));
    this.session = session;
    this.member = member;
    this.audience = viewersChip();
    this.level = 1;
    this.muted = false;
    this.blocked = false;
    this.video = h('video', { autoplay: true, playsInline: true });
    this.mute = h('button.round', { type: 'button', onclick: () => this.setVolume(this.level, !this.muted) });
    this.slider = h('input', { type: 'range', min: 0, max: 100, 'aria-label': 'Volume', oninput: () => this.setVolume(this.slider.value / 100, false) });
    this.volume = h('div.volume', {}, this.slider, this.mute);
    /** Does the person want to see this stream? It starts as yes, and only counts for this one and for who stopped it. */
    this.wanted = true;
    this.quit = h('button.round', { type: 'button', title: tr`Parar de assistir`, 'aria-label': tr`Parar de assistir`, onclick: () => this.halt() }, icon('monitor-off', 18));
    this.still = h('canvas.still', { width: 480, height: 270, hidden: true });
    this.stats = statsBox();
    /** The quality chosen for this stream only, or null for the one of the settings. */
    this.chosen = null;
    this.gear = qualityMenu({ now: () => ({ screen: this.member.screen ?? {}, asked: this.asked }), pick: (q) => {
      this.chosen = q;
      this.askQuality();
    } });
    this.el.append(this.video, this.still, this.middle, this.stats.el, this.label, this.marks, this.volume, ...(this.gear.list ? [this.gear.list] : []));
    this.setVolume(1, false);
    this.open();
  }

  describe(text) {
    return tr`Transmissão de ${text}`;
  }

  update(member, { owner }) {
    this.member = member;
    this.named(member.name, 'monitor', member.away && 'wifi-off');
    nameRemove(this.remove, member);
    this.owner = owner;
    this.show();
  }

  show() {
    const { member, owner } = this;
    fill(this.marks, [quality(member.screen), !!owner, this.wanted], () => [this.audience.el, h('span.quality', {}, quality(member.screen)), h('span.badge', {}, tr`Transmitindo`), this.wanted && this.gear.el, this.wanted && this.quit, owner && this.remove]);
    this.volume.hidden = !member.screen?.audio || !this.wanted;
    this.gone();
  }

  /** What to ask the streamer for: the choice for this stream or, without one, the standard of the settings. */
  get asked() {
    return this.chosen ?? watchPick();
  }

  askQuality() {
    this.watcher?.setPick(this.asked);
  }

  /** Dimmed when the person dropped. With the video still arriving, only the signaling server lost sight of them. */
  gone() {
    this.el.classList.toggle('away', !!this.member.away && this.watcher?.status !== 'live');
  }

  setVolume(level, muted) {
    if (level === 0) muted = true;
    else this.level = level;
    this.muted = muted;
    this.blocked = false;
    this.video.volume = this.level;
    this.video.muted = muted;
    this.slider.value = muted ? 0 : Math.round(this.level * 100);
    this.volume.classList.toggle('silent', muted);
    setIcon(this.mute, muted ? 'volume-x' : this.level < 0.5 ? 'volume-1' : 'volume-2', muted ? tr`Ativar som` : tr`Silenciar`, 18);
    this.mute.title = this.mute.getAttribute('aria-label');
  }

  /** Stops receiving the video and sound of this stream. The last frame stays dimmed, with the button to come back. */
  halt() {
    const { videoWidth: w, videoHeight: hgt } = this.video;
    if (w) {
      this.still.height = Math.round((this.still.width * hgt) / w);
      this.still.getContext('2d').drawImage(this.video, 0, 0, this.still.width, this.still.height);
    }
    this.wanted = false;
    this.close();
    this.still.hidden = false;
    this.el.classList.remove('live');
    this.el.classList.add('stopped');
    fill(this.middle, 'parado', () => [h('button.btn.primary.large', { type: 'button', onclick: () => this.resume() }, icon('eye', 20), tr`Assistir transmissão`)]);
    this.show();
    this.el.dispatchEvent(new CustomEvent('watching'));
  }

  resume() {
    this.wanted = true;
    this.still.hidden = true;
    this.el.classList.remove('stopped');
    this.last = null;
    this.open();
    this.show();
    this.el.dispatchEvent(new CustomEvent('watching'));
  }

  open() {
    this.watcher = new Watcher(this.session, this.member.id);
    this.askQuality();
    this.video.srcObject = this.watcher.stream;
    this.watcher.addEventListener('weak', () => {
      if (performance.now() - (this.weakAt ?? -Infinity) < 5 * 60_000) return;
      this.weakAt = performance.now();
      toast(tr`Sua internet não acompanha a transmissão de ${this.member.name}. Escolha uma qualidade menor na engrenagem do vídeo.`, null, 8000);
    });
    this.watcher.addEventListener('denied', ({ detail }) => toast(tr`${this.member.name} não consegue enviar ${qualityName(detail)} agora. Você recebe a qualidade mais próxima.`, null, 8000));
    this.watcher.addEventListener('status', () => {
      this.render();
      this.el.dispatchEvent(new CustomEvent('seeing'));
    });
    this.video.play().catch((e) => {
      if (e.name !== 'NotAllowedError') return;
      // Without a click first, the browser only lets it play without sound.
      this.blocked = true;
      this.video.muted = true;
      this.video.play().catch(() => {});
      this.render();
    });
    this.timer = setInterval(() => this.measure(), 1000);
    this.render();
    this.watcher.start().catch((e) => log('watch', e.message));
  }

  render() {
    const w = this.watcher;
    if (!w) return;
    this.el.classList.toggle('live', w.status === 'live' || w.status === 'lost');
    this.gone();
    const retry = h('button.btn', { type: 'button', onclick: () => w.start() }, tr`Tentar novamente`);
    const content = {
      connecting: () => [h('div.spinner'), h('span', { role: 'status' }, tr`Conectando…`)],
      lost: () => [h('div.spinner'), h('strong', { role: 'status' }, tr`Conexão perdida. Reconectando…`)],
      slow: () => [h('strong', { role: 'alert' }, w.reason === 'network'
        ? tr`Não foi possível conectar com ${this.member.name}.`
        : tr`${this.member.name} não respondeu.`), h('span', {}, w.reason === 'network' ? tr`Se você ou essa pessoa usa VPN, desative e tente novamente.` : tr`Essa pessoa pode estar sem conexão.`), h('div.pair', {}, retry, copyLogButton())],
      live: () => (this.blocked ? [h('button.btn.primary', { type: 'button', onclick: () => (this.setVolume(this.level, false), this.render()) }, icon('volume-2', 18), tr`Ativar som`)] : []),
      closed: () => [],
    }[w.status];
    fill(this.middle, [w.status, w.reason, this.blocked, this.member.name], content);
  }

  /** Numbers for the test results. */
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
      codec: s.codec ?? '–',
      loss: d('packetsLost') / Math.max(1, d('packetsLost') + d('packetsReceived')),
      dropped: s.video.framesDropped ?? 0,
      freezes: s.video.freezeCount ?? 0,
      frozen: s.video.totalFreezesDuration ?? 0,
    };
    this.stats.show(received(this.watcher.numbers));
    this.last = s;
  }

  close(tell = true) {
    clearInterval(this.timer);
    this.stats.show([]);
    this.watcher?.stop({ tell });
    this.watcher = null;
    this.video.srcObject = null;
  }
}
