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
  const modes = h('div.profiles', { role: 'radiogroup', 'aria-label': 'Perfil' });
  // The lines are already there, closed: showing one opens smoothly, and nothing arrives by surprise.
  const tips = effect(limits).map(() => h('p.sub'));
  const notes = h('div.tips', {}, tips.map((t) => h('div.tip', {}, t)));

  function use(next, values) {
    mode = next;
    limits = values;
    save(mode, limits);
    show();
    onChange?.(limits);
  }
  /** Touching any limit, in any profile, becomes Custom. */
  const change = (key) => (v) => use(CUSTOM, { ...limits, [key]: v });

  const cpus = navigator.hardwareConcurrency || 8;
  const ram = Math.max(2000, Math.min(8000, Math.floor((bridge.memMB || 8000) / 2 / 100) * 100));
  const gpu = toggle({ onchange: () => change('gpu')(gpu.checked) });
  const fields = {
    maxSend: choice('Resolução da transmissão', QUALITIES.toReversed().map((q) => [q, label(q)]), 'Resolução e FPS máximos ao transmitir.', change('maxSend')),
    maxWatch: choice('Resolução ao assistir', WATCH, WATCH_NOTE, change('maxWatch')),
    uploadMbps: slider('Limite de upload', { min: MINIMUM.uploadMbps, max: 200, step: 0.5, unit: ' Mbps', off: 'Sem limite', onChange: change('uploadMbps') }),
    cpuPct: slider('Aviso de uso da CPU', { min: MINIMUM.cpuPct, max: 99, step: 1, unit: '%', off: 'Não avisar', onChange: change('cpuPct') }),
    memMB: slider('Aviso de uso da RAM', { min: MINIMUM.memMB, max: ram, step: 50, unit: ' MB', off: 'Não avisar', onChange: change('memMB') }),
    cores: slider('Núcleos de CPU', { min: MINIMUM.cores, max: Math.max(1, cpus - 1), step: 1, unit: '', off: 'Todos', note: 'Usados na captura e na codificação. Aplicado na próxima transmissão.', onChange: change('cores') }),
    gpu: { ...row('Aceleração de hardware', 'Usa a GPU para codificar o vídeo. Aplicado na próxima transmissão.', gpu), set: (v) => (gpu.checked = v) },
  };

  // The general bitrate, in any profile. The number of each quality is adjusted when streaming.
  const names = Object.keys(LEVELS);
  const level = slider('Taxa de bits', {
    min: 0, max: names.length - 1, step: 1, text: (v) => LEVELS[names[v]], ends: false,
    note: 'Vale para todas as qualidades. O ajuste fino fica na hora de transmitir.', onChange: (v) => use(mode, { ...limits, level: names[v] }),
  });
  level.el.classList.add('level');

  const advanced = h('details.advanced', { open: store.get('advanced') === true, ontoggle: () => store.set('advanced', advanced.open) },
    h('summary', {}, icon('chevron-down', 16), 'Avançado'),
    h('div.rows', {}, Object.values(fields).map((f) => f.el)),
    notes,
  );

  function show() {
    const all = [...Object.entries(MODES), [CUSTOM, { name: 'Personalizado', text: 'Limites definidos por você em Avançado.' }]];
    modes.replaceChildren(...all.map(([id, m]) => h('label.option', {},
      h('input', { type: 'radio', name: 'profile', value: id, checked: id === mode, onchange: () => pick(id) }),
      h('strong', {}, m.name), h('span.sub', {}, m.text))));
    for (const [key, f] of Object.entries(fields)) f.set(limits[key]);
    level.set(names.indexOf(limits.level));
    effect(limits).forEach(([on, text], i) => {
      if (on) tips[i].textContent = text;
      tips[i].parentElement.classList.toggle('shown', on);
      tips[i].toggleAttribute('aria-hidden', !on);
    });
  }

  function pick(id) {
    if (id !== CUSTOM) return use(id, { ...MODES[id].limits });
    // The last values of the person or, the first time, the ones of the profile they were in.
    use(CUSTOM, custom() ?? limits);
    advanced.open = true;
    modes.querySelector('input:checked')?.focus();
  }

  const off = onUsage((u) => {
    fields.memMB.note(`Em uso: ${number(u.memMB)} MB`);
    fields.cpuPct.note(`Em uso: ${number(u.cpu)}%`);
    fields.uploadMbps.note(`Total da transmissão. Em uso: ${number((now?.().uploadKbps ?? 0) / 1000)} Mbps`);
  });
  for (const k of ['memMB', 'cpuPct']) fields[k].note('Em uso: –');
  fields.uploadMbps.note('Total da transmissão. Em uso: –');
  show();
  const { title, sounds, help } = common(() => box.close());
  const update = updateControl((text) => version.note(text));
  const version = row(`Versão ${spoken(bridge.version)}`, 'Atualizações automáticas.', update.button);
  version.el.classList.add('reserved');
  const box = dialog(
    title,
    h('section', {}, h('h3', {}, 'Perfil'), modes, h('div.rows', {}, level.el), advanced),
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
