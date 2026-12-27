// A tela de configurações. Ninguém precisa abrir para usar.
import { BRAND } from '../brand.mjs';
import { current, CUSTOM, custom, effect, label, MAX_BITRATE, MINIMUM, MODES, save } from '../settings.mjs';
import { copyLogButton } from './copylog.mjs';
import { dialog, h, store } from './dom.mjs';
import { icon } from './icons.mjs';
import { play, setSounds, soundsOn } from './sounds.mjs';
import { spoken, updateControl } from './updates.mjs';

const bridge = globalThis.ghostseat;
const number = (n) => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 });

/** Uma linha: nome e descrição à esquerda, controle à direita. Numa janela estreita, o controle desce. */
function row(name, note, control) {
  const text = h('span.sub', {}, note);
  text.hidden = !note;
  // Um botão dentro de um <label> perderia o próprio nome para ele.
  return { el: h(control instanceof HTMLButtonElement ? 'div.ajuste' : 'label.ajuste', {}, h('span.que', {}, name, text), h('span.controle-de', {}, control)), note: (t) => ((text.hidden = !t), text.textContent !== t && (text.textContent = t)) };
}

const toggle = (props) => h('input.interruptor', { type: 'checkbox', ...props });

/**
 * Um limite num controle deslizante. `off` é o nome da ponta em que não há limite: a da direita, ou a da
 * esquerda quando `offFirst`.
 */
function slider(name, { min, max, step, unit, off, offFirst = false, note = '', onChange }) {
  const input = h('input', { type: 'range', min: offFirst ? min - step : min, max: offFirst ? max : max + step, step, 'aria-label': name });
  const value = h('output');
  const isOff = (v) => (offFirst ? v < min : v > max);
  const read = () => (isOff(Number(input.value)) ? 0 : Number(input.value));
  const text = (v) => (v > 0 ? `${number(v)}${unit}` : off);
  const paint = () => {
    value.textContent = text(read());
    input.setAttribute('aria-valuetext', value.textContent);
    input.style.setProperty('--parte', `${((input.value - input.min) / (input.max - input.min)) * 100}%`);
  };
  // Enquanto arrasta, só o número acompanha. O limite muda quando a pessoa solta.
  input.addEventListener('input', paint);
  input.addEventListener('change', () => onChange(read()));
  return {
    ...row(name, note, [input, value]),
    set(v) {
      if (document.activeElement === input && input.matches(':active')) return;
      input.value = v > 0 ? v : offFirst ? min - step : max + step;
      paint();
    },
  };
}

function choice(name, options, note, onChange) {
  const select = h('select', { 'aria-label': name, onchange: () => onChange(select.value) }, options.map(([value, text]) => h('option', { value }, text)));
  return { ...row(name, note, select), set: (v) => (select.value = v) };
}

/** O que vale também na página do navegador. */
function common(close) {
  const sounds = toggle({ checked: soundsOn(), onchange: () => (setSounds(sounds.checked), play('entrou')) });
  return {
    title: h('div.titulo', {}, h('h2', {}, 'Configurações'), h('button.redondo', { type: 'button', 'aria-label': 'Fechar', onclick: close }, icon('x', 18))),
    sounds: h('section', {}, h('h3', {}, 'Sons'), row('Efeitos sonoros', 'Avisos de entrada, saída, transmissão e câmera. Não são transmitidos.', sounds).el),
    help: h('section', {}, h('h3', {}, 'Suporte'), row('Log de depuração', 'Dados técnicos para suporte. Não inclui nomes, senhas, links ou IPs.', copyLogButton()).el),
  };
}

function openWebSettings() {
  const { title, sounds, help } = common(() => box.close());
  const box = dialog(title, sounds, help);
  return box;
}

/** `onUsage` e `now` contam o que só a sala sabe: o gasto e o envio agora. */
export function openSettings({ onChange, onUsage, now }) {
  if (!bridge) return openWebSettings();
  let { mode, limits } = current();
  const modes = h('div.modos', { role: 'radiogroup', 'aria-label': 'Perfil' });
  // As linhas já estão lá, fechadas: mostrar uma abre com movimento, e nada chega de surpresa.
  const tips = effect(limits).map(() => h('p.sub'));
  const notes = h('div.dicas', {}, tips.map((t) => h('div.dica', {}, t)));

  function use(next, values) {
    mode = next;
    limits = values;
    save(mode, limits);
    show();
    onChange?.(limits);
  }
  /** Mexer em qualquer limite, em qualquer perfil, vira o Personalizado. */
  const change = (key) => (v) => use(CUSTOM, { ...limits, [key]: v });

  const cpus = navigator.hardwareConcurrency || 8;
  const ram = Math.max(2000, Math.min(8000, Math.floor((bridge.memMB || 8000) / 2 / 100) * 100));
  const gpu = toggle({ onchange: () => change('gpu')(gpu.checked) });
  const fields = {
    maxSend: choice('Resolução da transmissão', ['1080p60', '720p60', '720p30', '480p30'].map((q) => [q, label(q)]), 'Resolução e FPS máximos ao transmitir.', change('maxSend')),
    maxWatch: choice('Resolução ao assistir', [['normal', 'Original'], ['leve', '480p 30 FPS']], '480p reduz o uso de download e GPU.', change('maxWatch')),
    bitrateMbps: slider('Taxa de bits', { min: MINIMUM.bitrateMbps, max: MAX_BITRATE, step: 0.5, unit: ' Mbps', off: 'Automática', offFirst: true, note: 'Máximo por espectador. Diminui em conexões lentas.', onChange: change('bitrateMbps') }),
    uploadMbps: slider('Limite de upload', { min: MINIMUM.uploadMbps, max: 50, step: 0.5, unit: ' Mbps', off: 'Sem limite', onChange: change('uploadMbps') }),
    cpuPct: slider('Limite de CPU', { min: MINIMUM.cpuPct, max: 99, step: 1, unit: '%', off: 'Sem limite', onChange: change('cpuPct') }),
    memMB: slider('Limite de RAM', { min: MINIMUM.memMB, max: ram, step: 50, unit: ' MB', off: 'Sem limite', onChange: change('memMB') }),
    cores: slider('Núcleos de CPU', { min: MINIMUM.cores, max: Math.max(1, cpus - 1), step: 1, unit: '', off: 'Todos', note: 'Usados na captura e na codificação. Aplicado na próxima transmissão.', onChange: change('cores') }),
    gpu: { ...row('Aceleração de hardware', 'Usa a GPU para codificar o vídeo. Aplicado na próxima transmissão.', gpu), set: (v) => (gpu.checked = v) },
  };

  const advanced = h('details.avancado', { open: store.get('avancado') === true, ontoggle: () => store.set('avancado', advanced.open) },
    h('summary', {}, icon('chevron-down', 16), 'Avançado'),
    h('div.linhas', {}, Object.values(fields).map((f) => f.el)),
    notes,
  );

  function show() {
    const all = [...Object.entries(MODES), [CUSTOM, { name: 'Personalizado', text: 'Limites definidos por você em Avançado.' }]];
    modes.replaceChildren(...all.map(([id, m]) => h('label.opcao', {},
      h('input', { type: 'radio', name: 'modo', value: id, checked: id === mode, onchange: () => pick(id) }),
      h('strong', {}, m.name), h('span.sub', {}, m.text))));
    for (const [key, f] of Object.entries(fields)) f.set(limits[key]);
    effect(limits).forEach(([on, text], i) => {
      if (on) tips[i].textContent = text;
      tips[i].parentElement.classList.toggle('aberta', on);
      tips[i].toggleAttribute('aria-hidden', !on);
    });
  }

  function pick(id) {
    if (id !== CUSTOM) return use(id, { ...MODES[id].limits });
    // Os últimos valores da pessoa ou, na primeira vez, os do perfil em que ela estava.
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
  version.el.classList.add('variavel');
  const box = dialog(
    title,
    h('section', {}, h('h3', {}, 'Perfil'), modes, advanced),
    sounds,
    h('section', {}, h('h3', {}, 'Atualizações'), version.el),
    help,
    h('p.sub', {}, `${BRAND.name}. Licença AGPL-3.0. Inclui partes do Openlive. `, h('button.linkado', { type: 'button', onclick: () => bridge.openRepo() }, 'Código e créditos')),
  );
  box.classList.add('larga', 'rolavel', 'configuracoes');
  box.addEventListener('close', () => (off(), update.close()));
  return box;
}
