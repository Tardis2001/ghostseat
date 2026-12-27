// As configurações de desempenho. Os modos prontos só preenchem os mesmos limites do Avançado: não há
// dois sistemas.
import { store } from './ui/dom.mjs';

/** Das mais leves para as mais pesadas. */
export const QUALITIES = ['480p30', '480p60', '720p30', '720p60', '1080p60'];

/** Zero é "sem limite". */
export const MODES = {
  auto: { name: 'Automático', text: 'Usa o que precisar e diminui sozinho se o computador ou a internet apertarem.', limits: { memMB: 1000, cpuPct: 30, cores: 0, gpu: true, maxSend: '1080p60', maxWatch: 'normal', uploadMbps: 0 } },
  leve: { name: 'Leve', text: 'Gasta o mínimo. Para PC fraco ou para jogar algo pesado ao mesmo tempo.', limits: { memMB: 600, cpuPct: 10, cores: 0, gpu: true, maxSend: '720p30', maxWatch: 'leve', uploadMbps: 0 } },
  equilibrado: { name: 'Equilibrado', text: 'Boa imagem em 720p, com folga para o jogo.', limits: { memMB: 800, cpuPct: 20, cores: 0, gpu: true, maxSend: '720p60', maxWatch: 'normal', uploadMbps: 0 } },
  qualidade: { name: 'Qualidade', text: 'A melhor imagem possível. Para PC forte e internet boa.', limits: { memMB: 2000, cpuPct: 60, cores: 0, gpu: true, maxSend: '1080p60', maxWatch: 'normal', uploadMbps: 0 } },
};

/** O mínimo seguro de cada limite, tirado das medições (docs/desempenho.md). */
export const MINIMUM = { memMB: 450, cpuPct: 4, cores: 1, uploadMbps: 1.5 };

const same = (a, b) => Object.keys(b).every((k) => a[k] === b[k]);

export function load() {
  const saved = store.get('desempenho');
  const limits = { ...MODES.auto.limits };
  for (const [k, v] of Object.entries(saved ?? {})) if (typeof v === typeof limits[k]) limits[k] = v;
  for (const [k, min] of Object.entries(MINIMUM)) if (limits[k] > 0 && limits[k] < min) limits[k] = min;
  if (!QUALITIES.includes(limits.maxSend)) limits.maxSend = MODES.auto.limits.maxSend;
  return limits;
}

export function save(limits) {
  store.set('desempenho', limits);
}

/** O modo pronto que tem exatamente estes limites, ou null se a pessoa mexeu no Avançado. */
export const modeOf = (limits) => Object.keys(MODES).find((m) => same(limits, MODES[m].limits)) ?? null;

/** A escolhida, ou a maior permitida. */
export const capQuality = (wanted, max) => (QUALITIES.indexOf(wanted) > QUALITIES.indexOf(max) ? max : wanted);

/** O efeito de um limite, em uma frase. */
export function effect(limits) {
  const lines = [];
  if (limits.uploadMbps > 0 && limits.uploadMbps < 4) lines.push(`Com ${String(limits.uploadMbps).replace('.', ',')} Mbps de envio, a transmissão para uma pessoa fica perto de 480p.`);
  if (limits.cpuPct > 0 && limits.cpuPct < 8) lines.push('Com tão pouco processador, a transmissão pode ficar em 480p a 30 quadros.');
  if (!limits.gpu) lines.push('Sem a placa de vídeo, a transmissão fica em 720p a 30 quadros e o processador trabalha mais.');
  if (limits.memMB > 0 && limits.memMB < 550) lines.push('Com tão pouca memória, assistir a várias transmissões baixa a qualidade delas.');
  return lines;
}
