// Escolher o que transmitir. A lista de janelas quem mostra é o próprio sistema.
import { dialog, h, store } from './dom.mjs';
import { icon } from './icons.mjs';

const option = (group, value, checked, ...content) => h('label.opcao', {}, h('input', { type: 'radio', name: group, value, checked }), ...content);

const HARD = { '1080p60': 3, '720p60': 2, '720p30': 1, '480p30': 0 };

/**
 * Resolve com a escolha, ou null se a pessoa desistiu. `limits` são os das configurações, e `best` é uma
 * promessa com a maior qualidade que o teste rápido deste computador aguentou.
 */
export function askShare({ ownPicker, sources, limits, best }) {
  return new Promise((resolve) => {
    let answer = null;
    const last = store.get('transmitir') ?? {};
    const box = choose({ last, ownPicker, sources, limits, best }, (v) => {
      answer = v;
      box.close();
    });
    box.classList.add('larga', 'rolavel');
    box.addEventListener('close', () => resolve(answer));
  });
}

/** A lista de janelas e telas do Windows, com imagem. Atualiza sozinha sem perder a escolha. */
function sourceList(sources, onPick) {
  const el = h('div.fontes', { role: 'radiogroup', 'aria-label': 'Escolha' });
  const cards = new Map();
  let kind = 'window';
  let picked = null;
  let all = [];
  function show() {
    const wanted = all.filter((s) => s.kind === kind);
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
    show();
  };
  load();
  const timer = setInterval(load, 2500);
  return { el, stop: () => clearInterval(timer), setKind: (k) => ((kind = k), show()), get: () => all.find((s) => s.id === picked) ?? null };
}

function choose({ last, ownPicker, sources, limits, best }, finish) {
  const source = last.source === 'screen' ? 'screen' : 'window';
  const allowed = ['720p60', '1080p60', '720p30'].filter((q) => HARD[q] <= HARD[limits.maxSend]);
  const usual = allowed.includes('720p60') ? '720p60' : allowed[0] ?? '480p30';
  const picked = allowed.includes(last.quality) ? last.quality : usual;
  const sound = h('input', { type: 'checkbox', checked: last.audio !== false });
  const tip = h('div.dica', {}, icon('triangle-alert', 16), h('span', {}, 'O som do aplicativo do Discord nunca vai junto. Mas, se ele estiver aberto numa aba do navegador, feche a aba: não dá para separar o som dela.'));
  const go = h('button.botao.principal', { type: 'submit' }, icon('monitor-up', 18), 'Transmitir');
  const list = ownPicker ? sourceList(sources, () => (go.disabled = !list?.get())) : null;
  const heavy = h('p.sub', { hidden: true, role: 'status' });
  let strongest = null;
  best.then((b) => {
    strongest = b;
    // Sem uma escolha anterior, começa no que o computador aguenta.
    if (b && !last.quality && HARD[b] < HARD[usual]) (form.querySelector(`input[value="${HARD[b] >= 1 ? '720p30' : '480p30'}"]`) ?? {}).checked = true;
    warn();
  }, () => {});
  function warn() {
    const q = new FormData(form).get('quality');
    heavy.hidden = !(strongest && HARD[q] > HARD[strongest]);
    heavy.textContent = 'Essa qualidade é pesada para este computador. A imagem pode travar.';
  }
  const QUALITY = {
    '720p60': ['720p', '60 quadros. O ideal para a maioria.'],
    '1080p60': ['1080p', '60 quadros. Pede o dobro de internet.'],
    '720p30': ['Leve', '720p a 30 quadros. Para PC ou internet fracos.'],
    '480p30': ['Mínima', '480p a 30 quadros, pelo limite das configurações.'],
  };
  const form = h('form', { style: { display: 'contents' } },
    h('h2', {}, 'O que você quer transmitir?'),
    h('div.opcoes', { role: 'radiogroup', 'aria-label': 'O que transmitir' },
      option('source', 'window', source === 'window', icon('app-window', 28), h('strong', {}, 'Janela'), h('span.sub', {}, 'Um jogo ou programa, só com o som dele.')),
      option('source', 'screen', source === 'screen', icon('monitor', 28), h('strong', {}, 'Tela inteira'), h('span.sub', {}, 'Tudo o que aparece, com o som do PC, menos o Discord.'))),
    list?.el,
    h('div.opcoes.tres', { role: 'radiogroup', 'aria-label': 'Qualidade' }, (allowed.length ? allowed : ['480p30']).map((q) => option('quality', q, q === picked, h('strong', {}, QUALITY[q][0]), h('span.sub', {}, QUALITY[q][1])))),
    heavy,
    h('label.chave', {}, 'Transmitir o som', sound),
    tip,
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
    warn();
    list?.setKind(new FormData(form).get('source'));
  });
  list?.setKind(source);
  const box = dialog(form);
  box.addEventListener('close', () => list?.stop());
  return box;
}
