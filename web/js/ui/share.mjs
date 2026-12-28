// Picking what to share. On Linux the system itself shows the list of windows.
import { dialog, h, store } from './dom.mjs';
import { icon } from './icons.mjs';
import { number, slider, toggle } from './controls.mjs';
import { BITRATE, bitrates, capQuality, effort, handmade, HEIGHTS, hindrance, label, LEVELS, MAX_BITRATE, MIN_BITRATE, setHandmade, uploadText } from '../settings.mjs';
import { tr } from '../i18n.mjs';

const option = (group, value, checked, ...content) => h('label.option', {}, h('input', { type: 'radio', name: group, value, checked }), ...content);

/**
 * Resolves with the choice, or null if the person gave up. `limits` are the ones in the settings, `best` is a promise
 * with the highest quality the quick test of this computer could take, `people` how many others are in the room, `now` is what is on air, when it is a
 * swap, and `onLevel` gets the level of the bitrate if it changed here.
 */
export function askShare({ ownPicker, sources, limits, best, people = 0, now, onLevel = () => {} }) {
  return new Promise((resolve) => {
    let answer = null;
    const last = store.get('share') ?? {};
    const box = choose({ last: { ...last, ...now }, ownPicker, sources, limits, best, people, now, onLevel }, (v) => {
      answer = v;
      box.close();
    });
    box.classList.add('wide', 'scrolls');
    box.addEventListener('close', () => resolve(answer));
  });
}

/** The list of Windows windows and screens, with a picture. It refreshes itself without losing the choice. */
function sourceList(sources, onPick) {
  const el = h('div.sources', { role: 'radiogroup', 'aria-label': tr`Janelas e telas`, 'aria-busy': true });
  const cards = new Map();
  let kind = 'window';
  let picked = null;
  let all = [];
  // The list has a fixed height (app.css, .fontes): loading, changing the kind or being empty does not move the dialog.
  const state = h('p.sub.state', { role: 'status' }, h('span.spinner.tiny'), tr`Carregando…`);
  el.append(state);
  let loaded = false;
  function show() {
    const wanted = all.filter((s) => s.kind === kind);
    if (loaded) {
      state.hidden = wanted.length > 0;
      if (!wanted.length) state.replaceChildren(kind === 'screen' ? tr`Nenhuma tela encontrada` : tr`Nenhuma janela aberta`);
    }
    if (!wanted.some((s) => s.id === picked)) picked = kind === 'screen' ? wanted[0]?.id ?? null : null;
    for (const [id, c] of cards) if (!wanted.some((s) => s.id === id)) (c.el.remove(), cards.delete(id));
    for (const s of wanted) {
      let c = cards.get(s.id);
      if (!c) {
        c = { image: h('img.shot', { alt: '' }), name: h('span'), radio: h('input', { type: 'radio', name: 'fonte', value: s.id, onchange: () => ((picked = s.id), onPick()) }) };
        c.el = h('label.option.source', {}, c.radio, c.image, h('div.who', {}, s.icon && h('img', { src: s.icon, alt: '' }), c.name));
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

function choose({ last, ownPicker, sources, limits, best, people, now, onLevel }, finish) {
  const source = last.source === 'screen' ? 'screen' : 'window';
  const fits = (q) => capQuality(q, limits.maxSend) === q;
  const picked = capQuality(last.quality in BITRATE ? last.quality : '720p60', limits.maxSend);
  const sound = h('input', { id: 'transmitir-som', type: 'checkbox', checked: last.audio !== false });
  const about = h('span.bubble', { id: 'sobre-o-som', role: 'tooltip' }, tr`O som do aplicativo do Discord não é transmitido. Se o Discord estiver aberto no navegador, o som da chamada também será transmitido.`);
  const info = h('button.info', { type: 'button', 'aria-label': tr`Sobre o som`, 'aria-describedby': 'sobre-o-som' }, icon('info', 16), about);
  const go = h('button.btn.primary', { type: 'submit' }, icon(now ? 'replace' : 'monitor-up', 18), now ? tr`Trocar` : tr`Transmitir`);
  const list = ownPicker ? sourceList(sources, () => (go.disabled = !list?.get())) : null;
  let strongest = null;
  let touched = false;
  best.then((b) => {
    strongest = b;
    // Without an earlier choice, start at what the computer can take.
    if (b && !last.quality && !touched && effort(b) < effort(quality())) check(b);
    explain();
  }, () => {});

  // Two short choices instead of a list of eight. Above the limit of the settings, the option shows but does not work.
  const radios = (group, values, text) => h('div.options.short', { role: 'radiogroup', 'aria-label': text }, values.map((v) => option(group, String(v), false, h('strong', {}, group === 'height' ? `${v}p` : `${v} FPS`))));
  const heights = radios('height', HEIGHTS, tr`Resolução`);
  const rates = radios('fps', [30, 60], tr`Quadros por segundo`);
  const cost = h('p.sub.held', { role: 'status' });
  // Its place exists only if something in the settings can get in the way: the dialog never changes size.
  const barred = h('p.sub.held.bad', { role: 'status', hidden: !hindrance(limits, [MAX_BITRATE]) });
  // The same general choice of the settings, with one more place at the end: a number of the person's own, only for one
  // quality. It is never locked: dragging back to a level leaves that number, and the next one starts at the level.
  const names = Object.keys(LEVELS);
  let level = limits.level;
  const mine = {};
  const own = (q) => (q in mine ? mine[q] : handmade(q) ?? 0);
  const general = slider(tr`Taxa de bits`, { min: 0, max: names.length, step: 1, ends: false, text: (v) => LEVELS[names[v]] ?? tr`Personalizado`, note: ' ', onInput: (v) => {
    if (names[v]) [level, mine[quality()]] = [names[v], 0]; // What was there is forgotten.
    else if (!own(quality())) mine[quality()] = reference();
    explain();
  } });
  const exact = slider(tr`Taxa personalizada`, { min: MIN_BITRATE, max: MAX_BITRATE, step: 0.1, unit: ' Mbps', ends: false, note: ' ', onInput: (v) => ((mine[quality()] = v), explain()) });
  const customize = toggle({ 'aria-label': tr`Personalizar taxa de bits`, onchange: () => ((mine[quality()] = customize.checked ? reference() : 0), explain()) });
  /** Where a number of the person's own starts: the one of the level, or the middle one of the automatic. */
  const reference = () => bitrates(quality(), level === 'auto' ? 'medium' : level, 0)[0];
  const chosen = (el) => el.querySelector('input:checked')?.value;
  const quality = () => `${chosen(heights)}p${chosen(rates)}`;
  function check(q) {
    const [height, fps] = q.split('p');
    heights.querySelector(`[value="${height}"]`).checked = true;
    rates.querySelector(`[value="${fps}"]`).checked = true;
    for (const i of heights.querySelectorAll('input')) i.disabled = !fits(`${i.value}p30`);
  }
  /** One line for the choice, always in the same place. */
  function explain() {
    const slow = rates.querySelector('[value="60"]');
    slow.disabled = !fits(`${chosen(heights)}p60`);
    if (slow.disabled && slow.checked) rates.querySelector('[value="30"]').checked = true;
    const q = quality();
    const heavy = !!strongest && effort(q) > effort(strongest);
    const steps = bitrates(q, level, own(q));
    const range = bitrates(q, level, 0).map(number);
    general.set(own(q) ? names.length : names.indexOf(level));
    general.note(own(q) ? tr`${number(own(q))} Mbps, só para ${label(q)}.` : range.length > 1 ? tr`De ${range[0]} a ${range.at(-1)} Mbps, conforme a conexão.` : tr`${range[0]} Mbps para ${label(q)}.`);
    customize.checked = !!own(q);
    exact.set(own(q) || reference());
    exact.lock(!own(q));
    exact.note(tr`Valor fixo, só para esta qualidade.`);
    barred.textContent = hindrance(limits, steps);
    cost.textContent = heavy ? tr`Pode travar neste computador.` : uploadText(steps, people);
    cost.classList.toggle('bad', heavy);
  }
  check(picked);
  explain();
  const form = h('form', { style: { display: 'contents' } },
    h('h2', {}, now ? tr`Trocar janela ou tela` : tr`O que você quer transmitir?`),
    now && h('p.sub', {}, tr`A transmissão atual continua até você confirmar.`),
    h('div.options', { role: 'radiogroup', 'aria-label': tr`O que transmitir` },
      option('source', 'window', source === 'window', icon('app-window', 28), h('strong', {}, tr`Janela`), h('span.sub', {}, tr`Um jogo ou aplicativo, com o som dele`)),
      option('source', 'screen', source === 'screen', icon('monitor', 28), h('strong', {}, tr`Tela inteira`), h('span.sub', {}, tr`Toda a tela, com o som do computador`))),
    list?.el,
    h('div.quality-pick', {}, heights, rates),
    h('div.rates', {}, general.el, h('div.rate', {}, exact.el, customize)),
    cost, barred,
    h('div.switch-row', {}, h('span.with-info', {}, h('label', { htmlFor: 'transmitir-som' }, tr`Transmitir o som`), info), sound),
    h('div.actions', {}, h('button.btn', { type: 'button', onclick: () => finish(null) }, tr`Cancelar`), go),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const data = new FormData(form);
    const choice = { source: data.get('source'), quality: quality(), audio: sound.checked };
    store.set('share', choice);
    for (const [q, v] of Object.entries(mine)) setHandmade(q, v);
    if (level !== limits.level) onLevel(level);
    const s = list?.get();
    if (list && !s) return;
    finish(s ? { ...choice, window: s.window, monitor: s.monitor ?? undefined, title: s.name } : choice);
  });
  form.addEventListener('change', () => {
    touched = true;
    explain();
    list?.setKind(new FormData(form).get('source'));
  });
  list?.setKind(source);
  const box = dialog(form);
  box.addEventListener('close', () => list?.stop());
  return box;
}
