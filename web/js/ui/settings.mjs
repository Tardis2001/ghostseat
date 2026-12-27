// A tela de configurações, só no aplicativo. Ninguém precisa abrir para usar.
import { BRAND } from '../brand.mjs';
import { effect, load, MINIMUM, MODES, modeOf, save } from '../settings.mjs';
import { copyLogButton } from './copylog.mjs';
import { dialog, h, store } from './dom.mjs';
import { icon } from './icons.mjs';
import { play, setSounds, soundsOn } from './sounds.mjs';

const bridge = globalThis.ghostseat;
const comma = (n) => String(n).replace('.', ',');

/** Uma barra: quanto está usando e onde fica o limite. */
function gauge() {
  const fill = h('i');
  const text = h('span.sub', { role: 'status' }, 'medindo…');
  return {
    el: h('div.medidor', {}, h('div.trilho', {}, fill), text),
    set(value, limit, unit) {
      const part = limit > 0 ? value / limit : 0;
      fill.style.width = `${Math.min(100, Math.round(part * 100))}%`;
      fill.classList.toggle('cheio', part > 0.9);
      text.textContent = limit > 0 ? `usando ${comma(value)} de ${comma(limit)} ${unit}` : `usando ${comma(value)} ${unit}`;
    },
  };
}

/** O que vale também na página do navegador. */
function common(close) {
  const sounds = h('input', { type: 'checkbox', checked: soundsOn(), onchange: () => (setSounds(sounds.checked), play('entrou')) });
  return {
    title: h('div.titulo', {}, h('h2', {}, 'Configurações'), h('button.redondo', { type: 'button', 'aria-label': 'Fechar', onclick: close }, icon('x', 18))),
    sounds: [h('h3', {}, 'Sons'), h('label.chave', {}, h('span', {}, 'Sons da sala', h('span.sub', {}, 'Quando alguém entra, sai, transmite ou liga a câmera. Não vão junto na transmissão.')), sounds)],
    help: [h('h3', {}, 'Se algo deu errado'), h('div.ajuda', {}, h('p.sub', {}, 'Copie o log e mande para quem vai ajudar. Ele não leva nomes, senha, link da sala nem endereços, e nada é enviado sozinho.'), copyLogButton())],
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
  let limits = load();
  const modes = h('div.modos', { role: 'radiogroup', 'aria-label': 'Desempenho' });
  const notes = h('div.dicas');
  const fields = {};

  const change = (part) => {
    limits = { ...limits, ...part };
    save(limits);
    show();
    onChange?.(limits);
  };

  const number = (key, label, { unit, max, step = 1 }) => {
    const on = h('input', { type: 'checkbox', 'aria-label': `Limitar ${label.toLowerCase()}` });
    const input = h('input', { type: 'number', min: MINIMUM[key], max, step, 'aria-label': `${label}, em ${unit}` });
    on.onchange = () => change({ [key]: on.checked ? MODES.auto.limits[key] || (key === 'cores' ? Math.max(1, Math.floor(max / 2)) : 10) : 0 });
    input.onchange = () => change({ [key]: Math.min(max, Math.max(MINIMUM[key], Number(input.value.replace?.(',', '.') ?? input.value) || MINIMUM[key])) });
    const meter = key === 'cores' ? null : gauge();
    fields[key] = { on, input, meter };
    return h('div.ajuste', {}, h('label.chave', {}, h('span', {}, label), h('span.valor', {}, input, unit, on)), meter?.el);
  };
  const choice = (key, label, options) => {
    const select = h('select', { 'aria-label': label, onchange: () => change({ [key]: select.value }) }, options.map(([value, text]) => h('option', { value }, text)));
    fields[key] = { select };
    return h('div.ajuste', {}, h('label.chave', {}, h('span', {}, label), select));
  };
  const gpu = h('input', { type: 'checkbox', onchange: () => change({ gpu: gpu.checked }) });

  const advanced = h('details.avancado', { open: store.get('avancado') === true, ontoggle: () => store.set('avancado', advanced.open) },
    h('summary', {}, icon('chevron-down', 16), 'Avançado'),
    number('memMB', 'Memória', { unit: 'MB', max: 8000, step: 50 }),
    number('cpuPct', 'Processador', { unit: '%', max: 100 }),
    number('cores', 'Núcleos do processador', { unit: 'núcleos', max: navigator.hardwareConcurrency || 8 }),
    number('uploadMbps', 'Envio de internet', { unit: 'Mbps', max: 200, step: 0.5 }),
    choice('maxSend', 'Qualidade máxima ao transmitir', [['1080p60', '1080p a 60 quadros'], ['720p60', '720p a 60 quadros'], ['720p30', '720p a 30 quadros'], ['480p30', '480p a 30 quadros']]),
    choice('maxWatch', 'Qualidade ao assistir', [['normal', 'A de quem transmite'], ['leve', 'Leve (480p), gasta menos internet']]),
    h('div.ajuste', {}, h('label.chave', {}, h('span', {}, 'Usar a placa de vídeo para transmitir'), gpu)),
    notes,
  );

  function show() {
    const mode = modeOf(limits);
    modes.replaceChildren(...Object.entries(MODES).map(([id, m]) => h('label.opcao', {},
      h('input', { type: 'radio', name: 'modo', value: id, checked: id === mode, onchange: () => change(m.limits) }),
      h('strong', {}, m.name), h('span.sub', {}, m.text))));
    for (const [key, f] of Object.entries(fields)) {
      if (f.select) f.select.value = limits[key];
      else {
        f.on.checked = limits[key] > 0;
        f.input.disabled = !limits[key];
        f.input.value = limits[key] || '';
      }
    }
    gpu.checked = limits.gpu;
    notes.replaceChildren(...effect(limits).map((t) => h('p.sub', {}, t)), ...(mode ? [] : [h('p.sub', {}, 'Limites ajustados por você.')]));
  }

  const off = onUsage((u) => {
    fields.memMB.meter.set(u.memMB, limits.memMB, 'MB');
    fields.cpuPct.meter.set(Math.round(u.cpu * 10) / 10, limits.cpuPct, '%');
    fields.uploadMbps.meter.set(Math.round((now?.().uploadKbps ?? 0) / 100) / 10, limits.uploadMbps, 'Mbps');
  });
  show();
  const { title, sounds, help } = common(() => box.close());
  const box = dialog(
    title,
    h('h3', {}, 'Desempenho'),
    modes,
    advanced,
    h('div.acoes', {}, h('button.botao', { type: 'button', onclick: () => change(MODES.auto.limits) }, icon('rotate-ccw', 16), 'Restaurar padrão')),
    sounds,
    help,
    h('h3', {}, 'Sobre'),
    h('p.sub', {}, `${BRAND.name} ${bridge.version}. Programa livre, sob a licença AGPL-3.0, com partes do Openlive. `,
      h('button.linkado', { type: 'button', onclick: () => bridge.openRepo() }, 'Código e créditos')),
  );
  box.classList.add('larga', 'rolavel');
  box.addEventListener('close', off);
  return box;
}
