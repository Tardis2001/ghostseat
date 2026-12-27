// Picking what to share. On Linux the system itself shows the list of windows.
import { dialog, h, store } from './dom.mjs';
import { icon } from './icons.mjs';
import { label } from '../settings.mjs';

const option = (group, value, checked, ...content) => h('label.opcao', {}, h('input', { type: 'radio', name: group, value, checked }), ...content);

const HARD = { '1080p60': 3, '720p60': 2, '720p30': 1, '480p30': 0 };

/**
 * Resolves with the choice, or null if the person gave up. `limits` are the ones in the settings, `best` is a promise
 * with the highest quality the quick test of this computer could take, and `now` is what is on air, when it is a
 * swap.
 */
export function askShare({ ownPicker, sources, limits, best, now }) {
  return new Promise((resolve) => {
    let answer = null;
    const last = store.get('transmitir') ?? {};
    const box = choose({ last: { ...last, ...now }, ownPicker, sources, limits, best, now }, (v) => {
      answer = v;
      box.close();
    });
    box.classList.add('larga', 'rolavel');
    box.addEventListener('close', () => resolve(answer));
  });
}

/** The list of Windows windows and screens, with a picture. It refreshes itself without losing the choice. */
function sourceList(sources, onPick) {
  const el = h('div.fontes', { role: 'radiogroup', 'aria-label': 'Janelas e telas', 'aria-busy': true });
  const cards = new Map();
  let kind = 'window';
  let picked = null;
  let all = [];
  // The list has a fixed height (app.css, .fontes): loading, changing the kind or being empty does not move the dialog.
  const state = h('p.sub.estado', { role: 'status' }, h('span.giro.pequeno'), 'Carregando…');
  el.append(state);
  let loaded = false;
  function show() {
    const wanted = all.filter((s) => s.kind === kind);
    if (loaded) {
      state.hidden = wanted.length > 0;
      if (!wanted.length) state.replaceChildren(kind === 'screen' ? 'Nenhuma tela encontrada' : 'Nenhuma janela aberta');
    }
    if (!wanted.some((s) => s.id === picked)) picked = kind === 'screen' ? wanted[0]?.id ?? null : null;
    for (const [id, c] of cards) if (!wanted.some((s) => s.id === id)) (c.el.remove(), cards.delete(id));
    for (const s of wanted) {
      let c = cards.get(s.id);
      if (!c) {
        c = { image: h('img.mostra', { alt: '' }), name: h('span'), radio: h('input', { type: 'radio', name: 'fonte', value: s.id, onchange: () => ((picked = s.id), onPick()) }) };
        c.el = h('label.opcao.fonte', {}, c.radio, c.image, h('div.quem', {}, s.icon && h('img', { src: s.icon, alt: '' }), c.name));
        cards.set(s.id, c);
        el.append(c.el);
      }
      if (s.image && c.image.src !== s.image) c.image.src = s.image;
      c.name.textContent = s.name;
      c.el.title = s.name;
      c.radio.checked = s.id === picked;
    }
    onPick();
  }
  const load = async () => {
    all = await sources().catch(() => all);
    loaded = true;
    el.removeAttribute('aria-busy');
    show();
  };
  load();
  const timer = setInterval(load, 2500);
  return { el, stop: () => clearInterval(timer), setKind: (k) => ((kind = k), show()), get: () => all.find((s) => s.id === picked) ?? null };
}

function choose({ last, ownPicker, sources, limits, best, now }, finish) {
  const source = last.source === 'screen' ? 'screen' : 'window';
  const allowed = ['720p60', '1080p60', '720p30'].filter((q) => HARD[q] <= HARD[limits.maxSend]);
  const usual = allowed.includes('720p60') ? '720p60' : allowed[0] ?? '480p30';
  const picked = allowed.includes(last.quality) ? last.quality : usual;
  const sound = h('input', { id: 'transmitir-som', type: 'checkbox', checked: last.audio !== false });
  const about = h('span.balao', { id: 'sobre-o-som', role: 'tooltip' }, 'O som do aplicativo do Discord não é transmitido. Se o Discord estiver aberto no navegador, o som da chamada também será transmitido.');
  const info = h('button.saiba', { type: 'button', 'aria-label': 'Sobre o som', 'aria-describedby': 'sobre-o-som' }, icon('info', 16), about);
  const go = h('button.botao.principal', { type: 'submit' }, icon(now ? 'replace' : 'monitor-up', 18), now ? 'Trocar' : 'Transmitir');
  const list = ownPicker ? sourceList(sources, () => (go.disabled = !list?.get())) : null;
  let strongest = null;
  let touched = false;
  best.then((b) => {
    strongest = b;
    // Without an earlier choice, start at what the computer can take.
    if (b && !last.quality && !touched && HARD[b] < HARD[usual]) (form.querySelector(`input[value="${HARD[b] >= 1 ? '720p30' : '480p30'}"]`) ?? {}).checked = true;
    warn();
  }, () => {});
  /** The warning takes the place of the description of each quality: the dialog keeps its size when the test ends. */
  function warn() {
    for (const [q, el] of notes) {
      const heavy = !!strongest && HARD[q] > HARD[strongest];
      el.textContent = heavy ? 'Pode travar neste computador' : QUALITY[q];
      el.classList.toggle('aviso', heavy);
    }
  }
  const QUALITY = {
    '720p60': 'Recomendado',
    '1080p60': 'Usa mais upload',
    '720p30': 'Usa menos CPU e GPU',
    '480p30': 'Limite definido nas configurações',
  };
  const notes = new Map((allowed.length ? allowed : ['480p30']).map((q) => [q, h('span.sub', {}, QUALITY[q])]));
  const form = h('form', { style: { display: 'contents' } },
    h('h2', {}, now ? 'Trocar janela ou tela' : 'O que você quer transmitir?'),
    now && h('p.sub', {}, 'A transmissão atual continua até você confirmar.'),
    h('div.opcoes', { role: 'radiogroup', 'aria-label': 'O que transmitir' },
      option('source', 'window', source === 'window', icon('app-window', 28), h('strong', {}, 'Janela'), h('span.sub', {}, 'Um jogo ou aplicativo, com o som dele')),
      option('source', 'screen', source === 'screen', icon('monitor', 28), h('strong', {}, 'Tela inteira'), h('span.sub', {}, 'Toda a tela, com o som do computador'))),
    list?.el,
    h('div.opcoes.tres', { role: 'radiogroup', 'aria-label': 'Qualidade' }, [...notes].map(([q, note]) => option('quality', q, q === picked, h('strong', {}, label(q)), note))),
    h('div.chave', {}, h('span.com-info', {}, h('label', { htmlFor: 'transmitir-som' }, 'Transmitir o som'), info), sound),
    h('div.acoes', {}, h('button.botao', { type: 'button', onclick: () => finish(null) }, 'Cancelar'), go),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const data = new FormData(form);
    const choice = { source: data.get('source'), quality: data.get('quality'), audio: sound.checked };
    store.set('transmitir', choice);
    const s = list?.get();
    if (list && !s) return;
    finish(s ? { ...choice, window: s.window, monitor: s.monitor ?? undefined, title: s.name } : choice);
  });
  form.addEventListener('change', () => {
    touched = true;
    list?.setKind(new FormData(form).get('source'));
  });
  list?.setKind(source);
  const box = dialog(form);
  box.addEventListener('close', () => list?.stop());
  return box;
}
