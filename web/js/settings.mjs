// As configurações de desempenho. Um perfil é só um conjunto pronto dos mesmos limites do Avançado: não há
// dois sistemas. Mexer em qualquer limite vira o perfil Personalizado, que fica guardado.
import { store } from './ui/dom.mjs';

/** Das mais leves para as mais pesadas. */
export const QUALITIES = ['480p30', '480p60', '720p30', '720p60', '1080p60'];

/** 720p60 → 720p 60 FPS */
export const label = (quality) => String(quality).replace(/^(\d+p)(\d+)$/, '$1 $2 FPS');

export const CUSTOM = 'personalizado';
/** Zero é "sem limite", e na taxa de bits é "automática". */
export const MODES = {
  auto: { name: 'Automático', text: 'Até 1080p 60 FPS. Reduz a qualidade acima de 30% de CPU ou 1 GB de RAM.', limits: { memMB: 1000, cpuPct: 30, cores: 0, gpu: true, maxSend: '1080p60', maxWatch: 'normal', uploadMbps: 0, bitrateMbps: 0 } },
  leve: { name: 'Leve', text: 'Até 720p 30 FPS. Limites de 10% de CPU e 600 MB de RAM. Assiste em 480p.', limits: { memMB: 600, cpuPct: 10, cores: 0, gpu: true, maxSend: '720p30', maxWatch: 'leve', uploadMbps: 0, bitrateMbps: 0 } },
  qualidade: { name: 'Qualidade', text: 'Até 1080p 60 FPS. Limites de 60% de CPU e 2 GB de RAM.', limits: { memMB: 2000, cpuPct: 60, cores: 0, gpu: true, maxSend: '1080p60', maxWatch: 'normal', uploadMbps: 0, bitrateMbps: 0 } },
};

/** O mínimo seguro de cada limite, tirado das medições (docs/performance.md). */
export const MINIMUM = { memMB: 450, cpuPct: 4, cores: 1, uploadMbps: 1.5, bitrateMbps: 1 };
/** O maior valor da taxa de bits, o mesmo do motor (motor/internal/media/quality.go). */
export const MAX_BITRATE = 20;

const same = (a, b) => Object.keys(b).every((k) => a[k] === b[k]);

/** Só entra o que existe, no tipo certo e acima do mínimo. */
function clean(saved) {
  const limits = { ...MODES.auto.limits };
  for (const [k, v] of Object.entries(saved ?? {})) if (k in limits && typeof v === typeof limits[k]) limits[k] = v;
  for (const [k, min] of Object.entries(MINIMUM)) if (limits[k] > 0 && limits[k] < min) limits[k] = min;
  limits.bitrateMbps = Math.min(limits.bitrateMbps, MAX_BITRATE);
  if (!QUALITIES.includes(limits.maxSend)) limits.maxSend = MODES.auto.limits.maxSend;
  return limits;
}

/** O perfil escolhido e os limites dele. */
export function current() {
  const saved = store.get('desempenho');
  if (saved?.mode in MODES) return { mode: saved.mode, limits: { ...MODES[saved.mode].limits } };
  if (saved?.mode === CUSTOM) return { mode: CUSTOM, limits: clean(store.get(CUSTOM)) };
  if (!saved) return { mode: 'auto', limits: { ...MODES.auto.limits } };
  // Até a 0.4.0 ficavam guardados só os limites. O perfil Equilibrado, que não existe mais, vira Automático.
  const limits = clean(saved);
  const mode = modeOf(limits);
  if (mode) return { mode, limits };
  if (saved.memMB === 800 && saved.cpuPct === 20 && saved.maxSend === '720p60') return { mode: 'auto', limits: { ...MODES.auto.limits } };
  return { mode: CUSTOM, limits };
}

export const load = () => current().limits;

export function save(mode, limits) {
  if (mode === CUSTOM) store.set(CUSTOM, limits);
  store.set('desempenho', { mode });
}

/** Os últimos valores do Personalizado, ou null se a pessoa nunca mexeu. */
export const custom = () => (store.get(CUSTOM) ? clean(store.get(CUSTOM)) : null);

/** O perfil pronto que tem exatamente estes limites, ou null. */
export const modeOf = (limits) => Object.keys(MODES).find((m) => same(limits, MODES[m].limits)) ?? null;

/** A escolhida, ou a maior permitida. */
export const capQuality = (wanted, max) => (QUALITIES.indexOf(wanted) > QUALITIES.indexOf(max) ? max : wanted);

/** O efeito de cada limite apertado: [vale agora?, a frase]. Sempre as mesmas linhas, na mesma ordem. */
export function effect({ uploadMbps, cpuPct, gpu, memMB }) {
  return [
    [uploadMbps > 0 && uploadMbps < 4, `Com ${String(uploadMbps).replace('.', ',')} Mbps de upload, a qualidade cai para cerca de 480p.`],
    [cpuPct > 0 && cpuPct < 8, 'Abaixo de 8% de CPU, a transmissão pode cair para 480p 30 FPS.'],
    [!gpu, 'Sem aceleração de hardware, o máximo é 720p 30 FPS.'],
    [memMB > 0 && memMB < 550, 'Abaixo de 550 MB de RAM, assistir a duas transmissões pode reduzir a qualidade.'],
  ];
}
