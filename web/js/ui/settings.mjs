// The settings screen. Nobody needs to open it to use the app.
import { BRAND } from '../brand.mjs';
import { current, CUSTOM, custom, effect, label, LEVELS, MINIMUM, MODES, QUALITIES, save, setWatchPick, WATCH, watchPick } from '../settings.mjs';
import { copyLogButton } from './copylog.mjs';
import { dialog, h, store } from './dom.mjs';
import { icon } from './icons.mjs';
import { number, row, slider, toggle } from './controls.mjs';
import { serverRow } from './server.mjs';
import { play, setSounds, soundsOn } from './sounds.mjs';
import { setStats, statsOn } from './stats.mjs';
import { spoken, updateControl } from './updates.mjs';

const bridge = globalThis.ghostseat;

const WATCH_NOTE = 'Resolução e FPS máximos ao assistir. Nunca acima do que está sendo transmitido.';

function choice(name, options, note, onChange) {
  const select = h('select', { 'aria-label': name, onchange: () => onChange(select.value) }, options.map(([value, text]) => h('option', { value }, text)));
  return { ...row(name, note, select), set: (v) => (select.value = v) };
}

/** What is also there on the browser page. */
function common(close) {
  const sounds = toggle({ checked: soundsOn(), onchange: () => (setSounds(sounds.checked), play('joined')) });
  const stats = toggle({ checked: statsOn(), onchange: () => setStats(stats.checked) });
  return {
    title: h('div.title', {}, h('h2', {}, 'Configurações'), h('button.round', { type: 'button', 'aria-label': 'Fechar', onclick: close }, icon('x', 18))),
    sounds: h('section', {}, h('h3', {}, 'Sons'), row('Efeitos sonoros', 'Avisos de entrada, saída, transmissão e câmera. Não são transmitidos.', sounds).el),
    help: h('section', {}, h('h3', {}, 'Suporte'), row('Estatísticas da transmissão', 'Mostra taxa de bits, FPS, latência e perda sobre cada transmissão. Só você vê.', stats).el, row('Log de depuração', 'Dados técnicos para suporte. Não inclui nomes, senhas, links ou IPs.', copyLogButton()).el),
  };
}

function openWebSettings({ onChange } = {}) {
  const { title, sounds, help } = common(() => box.close());
  const watch = choice('Resolução ao assistir', WATCH, WATCH_NOTE, (v) => (setWatchPick(v), onChange?.()));
  watch.set(watchPick());
  const box = dialog(title, h('section', {}, h('h3', {}, 'Vídeo'), watch.el), sounds, help);
  box.classList.add('wide');
  return box;
}

/** `onUsage` and `now` tell what only the room knows: the usage and the upload now. */
export function openSettings({ onChange, onUsage, now, inRoom = false }) {
  if (!bridge) return openWebSettings({ onChange });
  let { mode, limits } = current();
  const cpus = navigator.hardwareConcurrency || 8;
  const ram = Math.max(2000, Math.min(8000, Math.floor((bridge.memMB || 8000) / 2 / 100) * 100));

  function use(next, values) {
    mode = next;
    limits = values;
    save(mode, limits);
    show();
    onChange?.(limits);
  }

  // The stream: nothing here changes with the limits of the computer, and the other way around.
  const free = (key) => (v) => use(mode, { ...limits, [key]: v });
  const levels = Object.keys(LEVELS);
  const stream = {
    level: slider('Taxa de bits', { min: 0, max: levels.length - 1, step: 1, ends: false, text: (v) => LEVELS[levels[v]], note: 'Cada qualidade tem o próprio número, que aparece ao transmitir.', onChange: (v) => free('level')(levels[v]) }),
    uploadMbps: slider('Limite de upload', { min: MINIMUM.uploadMbps, max: 200, step: 0.5, unit: ' Mbps', off: 'Sem limite', onChange: free('uploadMbps') }),
    maxWatch: choice('Resolução ao assistir', WATCH, WATCH_NOTE, free('maxWatch')),
  };

  // The computer: three ready-made choices, and the person's own, which any detail turns into.
  const uses = [...Object.keys(MODES), CUSTOM];
  const names = { ...Object.fromEntries(Object.entries(MODES).map(([id, m]) => [id, m.name])), [CUSTOM]: 'Personalizado' };
  const change = (key) => (v) => use(CUSTOM, { ...limits, [key]: v });
  const computer = slider('Uso do computador', { min: 0, max: uses.length - 1, step: 1, ends: false, text: (v) => names[uses[v]], note: ' ', onChange: (v) => pick(uses[v]) });
  const gpu = toggle({ onchange: () => free('gpu')(gpu.checked) });
  const fields = {
    maxSend: choice('Resolução da transmissão', QUALITIES.toReversed().map((q) => [q, label(q)]), 'Resolução e FPS máximos ao transmitir.', change('maxSend')),
    cpuPct: slider('Aviso de uso da CPU', { min: MINIMUM.cpuPct, max: 99, step: 1, unit: '%', off: 'Não avisar', onChange: change('cpuPct') }),
    memMB: slider('Aviso de uso da RAM', { min: MINIMUM.memMB, max: ram, step: 50, unit: ' MB', off: 'Não avisar', onChange: change('memMB') }),
    cores: slider('Núcleos de CPU', { min: MINIMUM.cores, max: Math.max(1, cpus - 1), step: 1, unit: '', off: 'Todos', note: 'Usados na captura e na codificação. Aplicado na próxima transmissão.', onChange: change('cores') }),
  };
  // The lines are already there, closed: showing one opens smoothly, and nothing arrives by surprise.
  const tips = effect(limits).map(() => h('p.sub'));
  const notes = h('div.tips', {}, tips.map((t) => h('div.tip', {}, t)));
  const advanced = h('details.advanced', { open: store.get('advanced') === true, ontoggle: () => store.set('advanced', advanced.open) },
    h('summary', {}, icon('chevron-down', 16), 'Avançado'),
    h('div.rows', {}, Object.values(fields).map((f) => f.el)),
  );

  function show() {
    stream.level.set(levels.indexOf(limits.level));
    stream.uploadMbps.set(limits.uploadMbps);
    stream.maxWatch.set(limits.maxWatch);
    computer.set(uses.indexOf(mode));
    computer.note(MODES[mode]?.text ?? 'Definido por você em Avançado.');
    gpu.checked = limits.gpu;
    for (const [key, f] of Object.entries(fields)) f.set(limits[key]);
    effect(limits).forEach(([on, text], i) => {
      if (on) tips[i].textContent = text;
      tips[i].parentElement.classList.toggle('shown', on);
      tips[i].toggleAttribute('aria-hidden', !on);
    });
  }

  function pick(id) {
    if (id !== CUSTOM) return use(id, { ...limits, ...MODES[id].limits });
    // The last values of the person or, the first time, the ones they were in.
    use(CUSTOM, { ...limits, ...custom() });
    advanced.open = true;
  }

  const off = onUsage((u) => {
    fields.memMB.note(`Em uso: ${number(u.memMB)} MB`);
    fields.cpuPct.note(`Em uso: ${number(u.cpu)}%`);
    stream.uploadMbps.note(`Total da transmissão. Em uso: ${number((now?.().uploadKbps ?? 0) / 1000)} Mbps`);
  });
  for (const k of ['memMB', 'cpuPct']) fields[k].note('Em uso: –');
  stream.uploadMbps.note('Total da transmissão. Em uso: –');
  show();
  const { title, sounds, help } = common(() => box.close());
  const update = updateControl((text) => version.note(text));
  const version = row(`Versão ${spoken(bridge.version)}`, 'Atualizações automáticas.', update.button);
  version.el.classList.add('reserved');
  const box = dialog(
    title,
    h('section', {}, h('h3', {}, 'Transmissão'), h('div.rows', {}, Object.values(stream).map((f) => f.el))),
    h('section', {}, h('h3', {}, 'Limites do computador'), h('div.rows', {}, computer.el), notes, advanced),
    h('section', {}, h('h3', {}, 'Placa de vídeo'), row('Aceleração de hardware', 'Usa a GPU para codificar o vídeo. Aplicado na próxima transmissão.', gpu).el),
    sounds,
    !inRoom && h('section', {}, h('h3', {}, 'Conexão'), serverRow()),
    h('section', {}, h('h3', {}, 'Atualizações'), version.el),
    help,
    h('p.sub', {}, `${BRAND.name}. Licença AGPL-3.0. Inclui partes do Openlive. `, h('button.link', { type: 'button', onclick: () => bridge.openRepo() }, 'Código e créditos')),
  );
  box.classList.add('wide', 'scrolls', 'settings');
  box.addEventListener('close', () => (off(), update.close()));
  return box;
}
