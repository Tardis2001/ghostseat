// A sala. Todos os quadros do mesmo tamanho, ou um grande no centro e os outros em miniatura.
import { BRAND } from '../brand.mjs';
import { CameraPublisher } from '../camera.mjs';
import { ScreenPublisher } from '../engine.mjs';
import { hide } from '../log.mjs';
import { networkReport } from '../report.mjs';
import { Resources } from '../resources.mjs';
import { copyLogButton, copyText, setSummary } from './copylog.mjs';
import { confirm, dialog, fill, h, keep, store, toast } from './dom.mjs';
import { downloadLink } from './home.mjs';
import { icon, setIcon } from './icons.mjs';
import { Mini } from './mini.mjs';
import { enter, fit, grid, leave as fadeOut, moveTo, strip } from './motion.mjs';
import { openSettings } from './settings.mjs';
import { askShare } from './share.mjs';
import { changes, play } from './sounds.mjs';
import { audience, duration, errorText, spell } from './text.mjs';
import { MineTile, PersonTile, quality, StreamTile } from './tiles.mjs';
import { askCamera } from './webcam.mjs';

const IDLE_MS = 2600;
/** Quadros mais baixos que isto recebem a versão leve do vídeo. */
const SMALL = 300;
/** O que os quadros deixam livre: a faixa do relógio, a barra de baixo, os lados e o aviso acima da barra. */
const ROOM = { top: 46, bar: 96, side: 16, note: 28 };
const SMALL_ROOM = { top: 30, bar: 48, side: 6, note: 18 };
const list = (apps) => apps.map((a) => a.name).join(', ');

export function roomView(api, session, leave) {
  const publisher = ScreenPublisher.available ? new ScreenPublisher(session) : null;
  const camera = new CameraPublisher(session);
  const tiles = new Map();
  const resources = publisher && new Resources({ publisher, camera, watching: () => [...tiles.values()].some((t) => t instanceof StreamTile && t.watcher) });
  let focus = null;
  /** A pessoa já escolheu como ver: não muda sozinho. */
  let chosen = false;
  let people = store.get('participantes') ?? true;
  let paused = false;
  let pausedNote = null;

  const stage = h('main.palco');
  // Sozinho na sala, um cartão no canto de cima mostra o código grande, para ditar. Some quando alguém entra.
  const inviteCode = h('strong');
  const invite = h('aside.convite', { hidden: true, 'aria-label': 'Convite' },
    h('span', {}, 'Convide seus amigos'),
    h('button.codigao', { type: 'button', title: 'Copiar código', 'aria-label': 'Copiar código do convite', onclick: copyCode }, inviteCode),
    h('span.sub', {}, 'Envie o código ou ', h('button.linkado', { type: 'button', onclick: copyLink }, 'copie o link')));
  // O tempo da sala, igual para todos: conta desde que ela foi criada.
  const clock = h('div.relogio', { role: 'timer', 'aria-label': 'Tempo da sala', hidden: session.openedAt == null });
  const tick = () => {
    clock.hidden = session.openedAt == null;
    if (!clock.hidden) clock.textContent = duration(performance.now() - session.openedAt);
  };
  tick();
  const ticking = setInterval(tick, 1000);
  const empty = h('p.vazio', {}, api.isApp ? 'Nenhuma transmissão no momento. Clique em Transmitir para iniciar.' : 'Nenhuma transmissão no momento.');
  const offline = h('div.faixa', { hidden: true, role: 'status' }, 'Sem conexão. Reconectando…');
  const control = (name, label, onclick, kind = '') => h(`button.controle${kind}`, { type: 'button', 'aria-label': label, onclick }, icon(name, 22));

  // A ordem é a de quem vem do Discord: câmera, transmitir e opções no meio, e sair separado.
  // O desenho diz como a câmera está, como no Discord: riscada é desligada. O texto diz o que o clique faz.
  const cam = control('video-off', 'Ligar câmera', () => (camera.on ? camera.stop() : onCamera()));
  const camPick = control('chevron-up', 'Opções de câmera', onCamera, '.seta');
  const cams = h('div.grupo', { hidden: !CameraPublisher.available }, cam, camPick);
  const share = control('monitor-up', 'Transmitir', onShare, api.isApp ? '.principal' : '.apagado');
  const swap = control('replace', 'Trocar janela ou tela', onChangeSource);
  swap.hidden = true;
  const gear = control('settings', 'Configurações', onSettings);
  const exit = control('log-out', 'Sair da sala', onLeave, '.perigo');
  const copy = control('link', 'Copiar link', copyLink, '.menor');
  copy.dataset.link = session.link;
  const codeText = h('span');
  const code = h('button.controle.menor.codigo', { type: 'button', 'aria-label': 'Copiar código', onclick: copyCode }, codeText);
  const peopleButton = control('users', 'Ocultar participantes', () => {
    people = !people;
    store.set('participantes', people);
    arrange();
  }, '.menor');
  const back = control('layout-grid', 'Ver em grade', () => pick(null), '.menor');
  const full = control('maximize', 'Tela cheia', toggleFull, '.menor');
  const mini = publisher && Mini.available ? new Mini((want) => publisher.float(want), onMini) : null;
  const small = control('picture-in-picture-2', 'Janela flutuante', () => mini.toggle(true), '.menor');
  small.hidden = !mini;
  // Na janelinha, a faixa de cima serve de alça para arrastar.
  const grow = h('button', { type: 'button', title: 'Restaurar janela', 'aria-label': 'Restaurar janela', onclick: () => mini.toggle(false) }, icon('maximize', 14));
  const handle = h('header.alca', {}, h('i'), grow);
  const grip = h('div.puxador', { 'aria-hidden': 'true' });
  mini?.grip(grip);
  const status = h('button.botao.simples', { type: 'button', hidden: true, 'aria-label': 'Detalhes da transmissão', onclick: () => showPanel(panel.hidden) });
  const bar = h('footer.barra', {}, h('div.lado', {}, code, copy, status), cams, h('div.grupo', {}, share, swap, gear), exit, h('div.lado.fim', {}, peopleButton, back, small, full));
  const panel = h('aside.painel', { hidden: true });
  const el = h('div.sala', {}, stage, clock, invite, empty, panel, bar, offline, handle, grip);

  function copyLink() {
    copyText(session.link, 'Link copiado');
  }
  function copyCode() {
    copyText(session.short.toUpperCase(), 'Código copiado');
  }

  // --- quadros ---

  /** Numa tela inteira em que esta janela aparece, quem assiste leria o código: ele some até parar. */
  function showCode() {
    const seen = publisher?.status === 'live' && publisher.source === 'screen' && !publisher.previewSafe;
    const text = seen ? '••• •••' : spell(session.short);
    code.hidden = !session.short;
    if (codeText.textContent !== text) codeText.textContent = inviteCode.textContent = text;
  }

  function sync() {
    hide(...session.members.map((m) => m.name), session.short, spell(session.short));
    showCode();
    if (paused) return;
    // Cada pessoa num lugar só, na ordem em que entrou: a transmissão dela, com o nome, ou a inicial. A
    // câmera, se estiver ligada, fica ao lado da transmissão.
    const wanted = [];
    for (const m of session.members) {
      const mine = m.id === session.me;
      const streams = mine ? publisher?.status === 'live' || publisher?.status === 'starting' : !!m.screen;
      if (streams) wanted.push(mine ? ['minha', m] : [`${m.id}:tela`, m]);
      if (!streams || (mine ? camera.on : m.camera)) wanted.push([m.id, m]);
    }
    const keys = new Set(wanted.map(([k]) => k));

    for (const [key, tile] of tiles) {
      if (keys.has(key)) continue;
      tiles.delete(key);
      tile.close(false);
      fadeOut(tile.el);
      if (focus !== key) continue;
      // Quem estava ampliado começou a transmitir: a transmissão entra no lugar.
      const stream = key === session.me ? 'minha' : `${key}:tela`;
      focus = keys.has(stream) ? stream : null;
      chosen &&= !!focus;
    }
    for (const [key, m] of wanted) {
      let tile = tiles.get(key);
      if (!tile) {
        tile = key === 'minha' ? new MineTile(key, { onPick, onFull }) : key.endsWith(':tela') ? new StreamTile(key, session, m, { onPick, onFull, onRemove }) : new PersonTile(key, session, { onPick, onFull, onRemove });
        tile.fresh = true;
        // Parar e voltar a assistir muda o que cada pessoa envia: conta de novo o tamanho de cada quadro.
        tile.el.addEventListener('visto', () => arrange({ animate: false }));
        tiles.set(key, tile);
        stage.append(tile.el);
      }
      if (key === 'minha') tile.update(publisher, m.name);
      else {
        tile.update(m, { me: session.me, owner: session.self?.owner });
        if (tile instanceof PersonTile) tile.camera(m.id === session.me ? camera : null);
      }
    }
    // A ordem de `wanted`. Quem já estava não muda de lugar em relação aos outros.
    const order = wanted.map(([k]) => [k, tiles.get(k)]);
    tiles.clear();
    for (const [k, t] of order) tiles.set(k, t);

    // Uma transmissão só: já abre grande, que é o que a pessoa veio ver.
    const streams = [...tiles.keys()].filter((k) => k.endsWith(':tela'));
    if (!chosen && !focus && streams.length === 1) focus = streams[0];
    if (!chosen && focus && streams.length > 1) focus = null;
    const here = new Set(session.members.map((m) => m.id));
    publisher?.keepOnly(here);
    camera.keepOnly(here);
    arrange();
  }

  function onPick(tile) {
    chosen = true;
    pick(focus === tile.key ? null : tile.key);
  }

  /** Clique duplo: grande e em tela cheia, ou de volta. */
  function onFull(tile) {
    if (focus !== tile.key) pick(tile.key);
    toggleFull();
  }

  function pick(key) {
    chosen = true;
    focus = key;
    arrange();
  }

  function arrange({ animate = true } = {}) {
    if (paused) return;
    const { clientWidth: W, clientHeight: H } = el;
    if (!W || !H) return;
    const all = [...tiles.values()];
    const { top: TOP, bar: BAR, side: SIDE, note: NOTE } = mini?.on ? SMALL_ROOM : ROOM;
    const big = tiles.get(focus);
    const video = !!big && !(big instanceof PersonTile);
    // O convite flutua por cima. O aviso fica entre os quadros e a barra: os quadros param antes dele.
    invite.hidden = session.members.length > 1 || !session.short;
    el.classList.toggle('sozinha', !invite.hidden);
    empty.hidden = all.some((t) => !(t instanceof PersonTile));
    const below = BAR + (empty.hidden ? 0 : NOTE);
    const rest = all.filter((t) => t !== big);
    const showStrip = !!big && people && rest.length > 0;
    let places;
    if (big) {
      const thumb = Math.min(100, H * 0.18);
      // Na sala grande, as miniaturas ficam entre o relógio e o convite. Na pequena, abaixo da alça.
      const from = mini?.on ? TOP - 4 : 10;
      const side = !mini?.on && W > 620 ? 96 : SIDE;
      const thumbs = strip({ x: side, y: from, w: W - 2 * side }, rest.length, thumb);
      const top = showStrip ? from + thumbs[0].h + (mini?.on ? 4 : 10) : 0;
      const area = { x: 0, y: top, w: W, h: H - top };
      // Um vídeo usa a área inteira, com a proporção dele. Uma pessoa fica num quadro 16:9.
      const place = video ? area : fit({ x: SIDE, y: top + (showStrip ? SIDE : TOP), w: W - 2 * SIDE, h: area.h - (showStrip ? SIDE : TOP) - below });
      places = new Map([[big, place], ...rest.map((t, i) => [t, thumbs[i]])]);
    } else {
      const boxes = grid({ x: SIDE, y: TOP, w: W - 2 * SIDE, h: H - TOP - below }, all.length);
      places = new Map(all.map((t, i) => [t, boxes[i]]));
    }
    for (const [tile, box] of places) {
      const thumb = !!big && tile !== big;
      tile.el.classList.toggle('foco', tile === big);
      tile.el.classList.toggle('mini', thumb || box.w < 170);
      const hide = thumb && !showStrip;
      tile.el.style.visibility = hide ? 'hidden' : '';
      if (tile instanceof StreamTile) tile.watcher?.setView(hide || document.hidden ? 'nada' : box.h < SMALL || resources?.light ? 'mini' : 'grande');
      tile.el.style.zIndex = tile === big ? 1 : 2;
      moveTo(tile.el, box, { animate });
      if (tile.fresh) enter(tile.el);
      tile.fresh = false;
    }
    back.hidden = !big;
    peopleButton.hidden = !big || rest.length === 0;
    peopleButton.setAttribute('aria-label', people ? 'Ocultar participantes' : 'Mostrar participantes');
    peopleButton.style.opacity = people ? '' : '0.6';
    awake();
  }

  function onMini(on) {
    el.classList.toggle('janelinha', on);
    // Em tamanho pequeno, o que interessa é a transmissão de alguém: já abre nela.
    const other = [...tiles.values()].find((t) => t instanceof StreamTile);
    if (on && other && !(tiles.get(focus) instanceof StreamTile)) focus = other.key;
    showPanel(false);
    awake();
    arrange({ animate: false });
  }
  const onEscape = (e) => e.key === 'Escape' && mini?.on && !document.querySelector('dialog[open]') && mini.toggle(false);
  addEventListener('keydown', onEscape);

  // --- controles que somem ---

  let idle = 0;
  function awake() {
    el.classList.remove('quieta');
    clearTimeout(idle);
    const watching = tiles.get(focus) instanceof StreamTile && tiles.get(focus).watcher?.status === 'live';
    if (watching) idle = setTimeout(() => !document.querySelector('dialog[open]') && !bar.matches(':hover, :focus-within') && el.classList.add('quieta'), IDLE_MS);
  }
  for (const e of ['pointermove', 'pointerdown', 'keydown']) el.addEventListener(e, awake);

  function toggleFull() {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
    else [...tiles.values()].find((t) => t.key === focus)?.video?.webkitEnterFullscreen?.(); // iPhone: só o próprio vídeo.
  }
  const onFullChange = () => {
    const on = !!document.fullscreenElement;
    setIcon(full, on ? 'minimize' : 'maximize', on ? 'Sair da tela cheia' : 'Tela cheia');
  };
  document.addEventListener('fullscreenchange', onFullChange);
  const onVisible = () => arrange({ animate: false });
  document.addEventListener('visibilitychange', onVisible);
  const resize = new ResizeObserver(() => arrange({ animate: false }));
  resize.observe(el);

  // --- ações ---

  const watchers = () => [...tiles.values()].map((t) => t.watcher).filter(Boolean);
  setSummary(() => networkReport({ session, publisher, watchers: watchers() }));
  hide(...session.members.map((m) => m.name), store.get('nome'));

  async function onRemove(member) {
    const ok = await confirm({ title: `Remover ${member.name} da sala?`, text: 'Essa pessoa ainda poderá entrar com o código ou o link.', yes: 'Remover' });
    if (ok) session.remove(member.id).catch((e) => toast(errorText(e)));
  }

  function onSettings() {
    if (document.querySelector('dialog[open]')) return;
    openSettings({
      onChange: (limits) => resources.setLimits(limits),
      onUsage: (fn) => {
        const tell = () => fn(resources.usage);
        resources.addEventListener('usage', tell);
        return () => resources.removeEventListener('usage', tell);
      },
      now: () => ({ uploadKbps: [...(publisher?.viewers.values() ?? [])].reduce((n, v) => n + (v.sentKbps ?? 0), 0) }),
    });
  }

  /** Escolher e se ver antes. Com a câmera ligada, serve para trocar de câmera. */
  async function onCamera() {
    if (document.querySelector('dialog[open]')) return;
    const choice = await askCamera({ on: camera.on });
    if (choice) camera.start(choice.stream, choice.quality);
  }

  const live = () => publisher && publisher.status !== 'idle' && publisher.status !== 'error';

  async function onLeave() {
    const ok = await confirm({ title: 'Sair da sala?', text: live() ? 'Sua transmissão será encerrada.' : '', yes: 'Sair' });
    if (ok) leave();
  }

  async function onShare() {
    if (!publisher) return needApp();
    if (publisher.status === 'starting') return publisher.stop();
    if (publisher.status === 'live') {
      const n = publisher.viewers.size;
      const ok = await confirm({ title: 'Parar transmissão?', text: n ? `${audience(n)} no momento.` : '', yes: 'Parar' });
      if (ok) publisher.stop();
      return;
    }
    const choice = await askSource();
    if (choice) publisher.start(choice);
  }

  async function askSource(now) {
    if (document.querySelector('dialog[open]')) return null;
    const bridge = globalThis.ghostseat;
    return askShare({ ownPicker: bridge.ownPicker, sources: bridge.sources, limits: resources.limits, best: publisher.best(), now });
  }

  async function onChangeSource() {
    const choice = await askSource({ source: publisher.source, quality: publisher.quality, audio: publisher.info.audio });
    if (choice) publisher.change(choice);
  }

  /** O navegador não transmite: abre no aplicativo ou baixa. */
  function needApp() {
    const file = downloadLink();
    const q = new URLSearchParams({ sala: session.link, nome: store.get('nome') ?? '' });
    const box = dialog(
      h('h2', {}, 'Transmita pelo aplicativo'),
      file
        ? [
            h('a.botao.principal.grande', { href: `${BRAND.scheme}://entrar?${q}`, onclick: () => (box.close(), pause()) }, 'Abrir no aplicativo'),
            h('a.botao.grande', { href: file }, icon('download', 18), 'Baixar aplicativo'),
            h('p.sub', {}, 'Após instalar, volte a esta página e clique em Abrir no aplicativo.'),
          ]
        : h('p', {}, `A transmissão está disponível apenas no computador. Abra este link em um computador para instalar o ${BRAND.name}.`),
      h('button.botao.simples', { type: 'button', onclick: () => box.close() }, 'Fechar'),
    );
  }

  /** Aberto no aplicativo: esta página para os vídeos e o som, para não entrar na transmissão. */
  function pause() {
    paused = true;
    for (const t of tiles.values()) t.close();
    tiles.clear();
    focus = null;
    chosen = false;
    empty.hidden = invite.hidden = true;
    pausedNote = h('div.inicio', {}, h('div.cartao', {}, h('h2', {}, 'Sala aberta no aplicativo'), h('p.sub', {}, 'A reprodução nesta página foi pausada.'), h('button.botao.principal.grande', { type: 'button', onclick: () => {
      paused = false;
      pausedNote.remove();
      sync();
    } }, 'Continuar no navegador')));
    stage.replaceChildren(pausedNote);
  }

  // --- a minha transmissão ---

  let panelTimer = 0;
  let warned = '';
  /** Os detalhes abrem sozinhos quando há um aviso novo, e saem da frente depois. */
  function showPanel(on, forMs = 0) {
    clearTimeout(panelTimer);
    panel.hidden = !on || mini?.on || panel.childElementCount === 0;
    if (on && forMs) panelTimer = setTimeout(() => (panel.matches(':hover, :focus-within') ? showPanel(true, 3000) : showPanel(false)), forMs);
  }

  function onPublisher() {
    const { status: s, viewers, info, sound, kbps } = publisher;
    // A mesma regra da câmera: aceso é ligado. O vermelho fica só para Sair.
    share.classList.toggle('ligado', s === 'live');
    share.classList.toggle('principal', s !== 'live');
    setIcon(share, s === 'starting' ? 'x' : 'monitor-up', s === 'live' ? 'Parar transmissão' : s === 'starting' ? 'Cancelar' : 'Transmitir');
    showCode();
    status.hidden = s !== 'live';
    swap.hidden = s !== 'live';
    swap.disabled = !!publisher.changing;
    fill(status, viewers.size, () => [h('span.selo', {}, 'Transmitindo'), audience(viewers.size)]);

    const lines = [];
    const line = (name, warn, ...text) => lines.push(h(`div.linha${warn ? '.aviso' : ''}`, {}, icon(name, 16), h('span', {}, ...text)));
    if (s === 'live') {
      if (publisher.changing) line('replace', false, publisher.picking ? 'Escolha a nova fonte na janela do sistema.' : 'Trocando a fonte…');
      if (!info.hardware) line('gauge', true, 'GPU indisponível. O vídeo está sendo codificado pela CPU e pode reduzir o FPS dos jogos.');
      const tight = kbps > 0 && kbps < info.kbps * 0.7;
      // Se a internet aperta, a câmera cede antes da tela.
      camera.reduce(tight || !resources.plan.camera);
      const why = { processador: 'CPU', placa: 'GPU', memoria: 'RAM' }[resources.cause];
      if (why && quality(info) !== quality(publisher.first)) line('gauge', true, `Limite de ${why} atingido. Qualidade reduzida para ${quality(info)}.`);
      if (tight) line('wifi-off', true, 'Upload insuficiente. Qualidade reduzida.');
      if (info.audio && publisher.source !== 'test' && sound) {
        const voice = sound.out.some((a) => a.reason === 'discord');
        if (!sound.ok) line('volume-x', true, 'Som desativado: não foi possível separar o som do Discord.');
        else {
          line('volume-2', false, ...(sound.in.length ? ['Som: ', h('b', {}, list(sound.in))] : ['Nenhum som no momento']), voice ? '. Discord não incluído.' : '');
        }
      }
    }
    keep(panel, lines);
    const warnings = lines.filter((l) => l.classList.contains('aviso')).map((l) => l.textContent).join();
    if (s !== 'live') showPanel(false);
    else if (s !== onPublisher.last || (warnings && warnings !== warned)) showPanel(true, 10_000);
    else if (!lines.length) showPanel(false);
    warned = warnings;
    if (s === 'error') toast(errorText(publisher.error), publisher.error === 'janela_fechou' ? null : copyLogButton());
    api.setLive?.(s === 'live');
    if (s === 'live' && onPublisher.last !== 'live') resources.starting();
    if (s === 'live' && onPublisher.last !== 'live') play('transmitiu');
    if (s !== 'live' && onPublisher.last === 'live') play('parou');
    if (s !== onPublisher.last) sync();
    else tiles.get('minha')?.update(publisher);
    onPublisher.last = s;
  }

  // --- a sala ---

  camera.addEventListener('change', () => {
    setIcon(cam, camera.on ? 'video' : 'video-off', camera.on ? 'Desligar câmera' : 'Ligar câmera');
    cam.classList.toggle('ligado', camera.on);
    play(camera.on ? 'camera' : 'semCamera');
    sync();
  });

  let here = session.members;
  session.addEventListener('members', () => {
    for (const s of changes(here, session.members, session.me)) play(s);
    here = session.members;
    sync();
  });
  session.addEventListener('message', ({ detail: m }) => {
    const tile = tiles.get(m.media === 'camera' ? m.from : `${m.from}:tela`);
    if (tile?.watcher?.owns(m)) tile.watcher.receive(m).then(awake);
    else if (m.media === 'camera') camera.receive(m);
    else if (publisher) publisher.receive(m);
    else if (m.type === 'watch') session.send(m.from, 'refuse', m.media, m.call);
  });
  session.addEventListener('online', ({ detail }) => (offline.hidden = detail));
  publisher?.addEventListener('status', onPublisher);
  publisher?.addEventListener('stats', onPublisher);
  publisher?.addEventListener('kept', () => toast('Não foi possível trocar a fonte. A transmissão anterior continua.', copyLogButton()));
  resources?.addEventListener('change', () => {
    camera.reduce(!resources.plan.camera);
    arrange({ animate: false });
    if (publisher.status === 'live') onPublisher();
  });
  sync();
  play('entrou');

  return {
    el,
    destroy() {
      play('saiu');
      clearTimeout(idle);
      clearInterval(ticking);
      mini?.toggle(false);
      removeEventListener('keydown', onEscape);
      setSummary(null);
      resize.disconnect();
      resources?.close();
      document.removeEventListener('fullscreenchange', onFullChange);
      if (document.fullscreenElement) document.exitFullscreen();
      document.removeEventListener('visibilitychange', onVisible);
      publisher?.stop();
      camera.stop();
      for (const t of tiles.values()) t.close();
      tiles.clear();
      api.setLive?.(false);
    },
  };
}
