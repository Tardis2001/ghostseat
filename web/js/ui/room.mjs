import { BRAND } from '../brand.mjs';
import { ScreenPublisher } from '../engine.mjs';
import { networkReport } from '../report.mjs';
import { Watcher } from '../watcher.mjs';
import { dialog, h, store, toast } from './dom.mjs';
import { downloadLink } from './home.mjs';
import { errorText } from './text.mjs';

const initial = (name) => [...name][0].toLocaleUpperCase('pt-BR');
const avatar = (m) => h('span.bola', { style: { background: `var(--pessoa-${m.color})` }, 'aria-hidden': 'true' }, initial(m.name));
const people = (n) => (n === 1 ? '1 pessoa assistindo' : `${n} pessoas assistindo`);

export function roomView(api, session, leave) {
  const publisher = ScreenPublisher.available ? new ScreenPublisher(session) : null;
  /** Transmissões abertas ou fechadas pela pessoa: `id:mídia` -> quadro. */
  const tiles = new Map();
  const closedByHand = new Set();
  let paused = false;

  const top = h('header.topo');
  const stage = h('main.palco');
  const empty = h('div.vazio', {}, h('h2', {}, 'Ninguém está transmitindo'), h('p', {}, api.isApp ? 'Clique em Transmitir para começar, ou espere um amigo.' : 'Quando alguém transmitir, aparece aqui.'));
  const offline = h('div.faixa', { hidden: true, role: 'status' }, 'Sem internet. Tentando voltar…');

  const stream = h('button.botao.principal', { type: 'button', onclick: onStream }, 'Transmitir');
  const onAir = h('div.noar', { hidden: true }, h('span.aovivo', {}, 'NO AR'), h('span', { role: 'status' }));
  const copy = h('button.botao', { type: 'button', title: session.link, onclick: () => copyText(session.link, 'Link copiado. Mande para os seus amigos.') }, 'Copiar link');
  const report = h('button.botao', { type: 'button', onclick: async () => {
    report.disabled = true;
    await copyText(await networkReport({ session, publisher, watchers: [...tiles.values()].map((t) => t.watcher).filter(Boolean) }), 'Resultado copiado. Cole na conversa.');
    report.disabled = false;
  } }, 'Copiar resultado do teste');
  const bar = h('footer.barra', {}, onAir, stream, copy, report, h('button.botao.perigo', { type: 'button', onclick: leave }, 'Sair'));
  if (!api.isApp) stream.classList.replace('principal', 'apagado');
  const el = h('div.sala', {}, top, stage, bar, offline);

  async function copyText(text, done) {
    try {
      await navigator.clipboard.writeText(text);
      toast(done);
    } catch {
      dialog(h('h2', {}, 'Copie daqui'), h('textarea', { readOnly: true, rows: 6, value: text, style: { width: '100%' } }));
    }
  }

  function onStream() {
    if (!publisher) return needApp();
    if (publisher.status === 'live' || publisher.status === 'starting') publisher.stop();
    else publisher.start('test');
  }

  /** O navegador não transmite: abre no aplicativo ou baixa. */
  function needApp() {
    const file = downloadLink();
    const box = dialog(
      h('h2', {}, 'Para transmitir, use o aplicativo'),
      file
        ? [
            h('a.botao.principal.grande', { href: appLink(), onclick: () => (box.close(), pause()) }, 'Abrir no aplicativo'),
            h('a.botao.grande', { href: file }, 'Baixar o aplicativo'),
            h('p.sub', {}, 'Depois de instalar, volte aqui e clique em “Abrir no aplicativo”.'),
          ]
        : h('p', {}, `Só dá para transmitir pelo computador. Abra este link lá e instale o ${BRAND.name}.`),
      h('button.botao', { type: 'button', onclick: () => box.close() }, 'Fechar'),
    );
  }

  function appLink() {
    const q = new URLSearchParams({ sala: session.link, nome: store.get('nome') ?? '' });
    return `${BRAND.scheme}://entrar?${q}`;
  }

  /** Aberto no aplicativo: esta página para os vídeos e o som, para não entrar na transmissão. */
  function pause() {
    paused = true;
    for (const t of tiles.values()) t.close();
    tiles.clear();
    stage.replaceChildren(h('div.vazio', {}, h('h2', {}, 'Aberto no aplicativo'), h('button.botao.principal', { type: 'button', onclick: () => {
      paused = false;
      render();
    } }, 'Continuar assistindo aqui')));
  }

  function render() {
    top.replaceChildren(...session.members.map((m) => h(`span.pessoa${m.away ? '.ausente' : ''}`, { title: m.away ? 'Sem conexão' : '' },
      avatar(m),
      m.id === session.me ? `${m.name} (você)` : m.name,
      m.client === 'web' && h('span', { title: 'Pelo navegador', role: 'img', 'aria-label': 'pelo navegador' }, '🌐'),
      m.screen && h('span.aovivo', {}, 'AO VIVO'),
      session.self?.owner && m.id !== session.me && h('button.tirar', { type: 'button', title: `Tirar ${m.name} da sala`, 'aria-label': `Tirar ${m.name} da sala`, onclick: () => session.remove(m.id).catch((e) => toast(errorText(e))) }, '✕'))));

    if (paused) return;
    const wanted = new Map();
    for (const m of session.members) if (m.screen && m.id !== session.me) wanted.set(`${m.id}:screen`, m);
    for (const [key, tile] of tiles) {
      if (wanted.has(key)) continue;
      tile.close(false);
      tiles.delete(key);
      closedByHand.delete(key);
    }
    for (const [key, m] of wanted) {
      if (!tiles.has(key)) tiles.set(key, new Tile(session, m, closedByHand.has(key)));
      tiles.get(key).name(m.name);
    }
    const list = [...tiles.values()].map((t) => t.el);
    if (list.length) {
      // Só mexe no que mudou: tirar um vídeo da página e pôr de volta faria ele piscar.
      empty.remove();
      for (const e of [...stage.children]) if (!list.includes(e)) e.remove();
      list.forEach((e, i) => stage.children[i] !== e && stage.insertBefore(e, stage.children[i] ?? null));
    } else {
      stage.replaceChildren(empty);
    }
    stage.style.setProperty('--colunas', Math.ceil(Math.sqrt(list.length || 1)));
    publisher?.keepOnly(new Set(session.members.map((m) => m.id)));
  }

  function renderPublisher() {
    const { status } = publisher;
    stream.textContent = status === 'live' ? 'Parar' : status === 'starting' ? 'Começando…' : 'Transmitir';
    stream.classList.toggle('perigo', status === 'live');
    stream.classList.toggle('principal', status !== 'live');
    onAir.hidden = status !== 'live';
    onAir.lastChild.textContent = people(publisher.viewers.size);
    if (status === 'error') toast(errorText(publisher.error));
  }

  session.addEventListener('members', render);
  session.addEventListener('message', ({ detail: m }) => {
    if (m.type === 'watch' || m.type === 'unwatch') {
      if (publisher) publisher.receive(m);
      else session.send(m.from, 'refuse', m.media, m.call);
      return;
    }
    const tile = tiles.get(`${m.from}:${m.media}`);
    if (tile?.watcher?.owns(m)) tile.watcher.receive(m);
    else publisher?.receive(m);
  });
  session.addEventListener('online', ({ detail }) => (offline.hidden = detail));
  publisher?.addEventListener('status', renderPublisher);
  publisher?.addEventListener('stats', renderPublisher);
  render();

  return {
    el,
    destroy() {
      publisher?.stop();
      for (const t of tiles.values()) t.close();
      tiles.clear();
    },
  };
}

/** Um quadro: a transmissão de uma pessoa. */
class Tile {
  constructor(session, member, closed) {
    this.session = session;
    this.member = member;
    this.video = h('video', { autoplay: true, playsInline: true });
    this.label = h('span.etiqueta');
    this.detail = h('span.detalhe', { hidden: true });
    this.note = h('div.aviso');
    this.volume = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: 1, 'aria-label': 'Volume' });
    this.volume.oninput = () => {
      this.video.volume = Number(this.volume.value);
      this.video.muted = false;
    };
    this.actions = h('div.acoes', {},
      this.volume,
      h('button.botao', { type: 'button', onclick: () => this.fullscreen() }, 'Tela cheia'),
      h('button.botao', { type: 'button', onclick: () => this.pause() }, 'Fechar'));
    this.el = h('section.quadro', {}, this.video, this.detail, this.note, this.label, this.actions);
    if (closed) this.pause();
    else this.open();
  }

  name(v) {
    this.label.textContent = v;
    this.el.setAttribute('aria-label', `Transmissão de ${v}`);
  }

  fullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (this.el.requestFullscreen) this.el.requestFullscreen().catch(() => {});
    else this.video.webkitEnterFullscreen?.(); // iPhone: só o próprio vídeo.
  }

  open() {
    this.watcher = new Watcher(this.session, this.member.id);
    this.video.srcObject = this.watcher.stream;
    this.watcher.addEventListener('status', () => this.render());
    this.video.play().catch(() => {
      // Sem um clique antes, o navegador só deixa tocar sem som.
      this.video.muted = true;
      this.video.play().catch(() => {});
      this.muted = true;
      this.render();
    });
    this.timer = setInterval(() => this.measure(), 1000);
    this.render();
    this.watcher.start().catch((e) => console.warn('assistir:', e));
  }

  /** Parar de ver também para de receber. */
  pause() {
    this.close();
    this.note.replaceChildren(h('button.botao.principal', { type: 'button', onclick: () => this.open() }, 'Assistir'));
    this.detail.hidden = true;
    this.actions.hidden = true;
  }

  close(tell = true) {
    clearInterval(this.timer);
    this.watcher?.stop({ tell });
    this.watcher = null;
    this.video.srcObject = null;
  }

  render() {
    const w = this.watcher;
    if (!w) return;
    this.actions.hidden = w.status !== 'live';
    const retry = h('button.botao', { type: 'button', onclick: () => w.start() }, 'Tentar de novo');
    this.note.replaceChildren(...({
      connecting: [h('p', { role: 'status' }, 'Conectando…')],
      lost: [h('p', { role: 'status' }, 'A conexão caiu. Voltando…')],
      slow: [h('p', { role: 'alert' }, w.reason === 'rede'
        ? `A rede de ${this.member.name} ou a sua não permitiu a conexão direta.`
        : `${this.member.name} não respondeu. Pode estar sem internet.`), retry],
      live: this.muted ? [h('button.botao.principal', { type: 'button', onclick: () => {
        this.muted = false;
        this.video.muted = false;
        this.render();
      } }, 'Ligar o som')] : [],
      closed: [],
    })[w.status]);
  }

  async measure() {
    const s = await this.watcher?.stats();
    if (!s?.video || !this.last) return void (this.last = s);
    const sec = (s.at - this.last.at) / 1000;
    const d = (k) => (s.video[k] ?? 0) - (this.last.video?.[k] ?? 0);
    const frames = d('jitterBufferEmittedCount');
    this.numbers = {
      took: this.watcher.took,
      path: s.path,
      rtt: s.rttMs,
      fps: Math.round(d('framesDecoded') / sec),
      mbps: ((d('bytesReceived') * 8) / sec / 1e6).toFixed(1),
      buffer: frames ? Math.round((d('jitterBufferDelay') / frames) * 1000) : 0,
      lost: s.video.packetsLost ?? 0,
      size: `${s.video.frameWidth ?? 0}x${s.video.frameHeight ?? 0}`,
    };
    this.watcher.numbers = this.numbers;
    this.last = s;
    const n = this.numbers;
    this.detail.hidden = this.watcher.status !== 'live';
    this.detail.textContent = `conectou em ${(n.took / 1000).toFixed(1).replace('.', ',')} s · ${n.fps} fps · ${n.mbps.replace('.', ',')} Mbps · ida e volta ${n.rtt ?? '?'} ms`;
  }
}
