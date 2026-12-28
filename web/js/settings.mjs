// The performance settings. A profile is only a ready-made set of the same limits in Advanced: there are not two
// systems. Touching any limit becomes the Custom profile, which is kept.
import { store } from './ui/dom.mjs';

/** From the lightest to the heaviest. */
export const HEIGHTS = [360, 480, 720, 1080];
export const QUALITIES = HEIGHTS.flatMap((h) => [`${h}p30`, `${h}p60`]);
/**
 * The bitrate of each quality, per viewer, in Mbps: low, medium and high. Low is the engine's own
 * (engine/internal/media/quality.go).
 */
export const BITRATE = {
  '360p30': [0.7, 1.5, 2.5], '360p60': [1, 2, 4], '480p30': [1.2, 2.5, 4.5], '480p60': [2, 4, 7.5],
  '720p30': [2.5, 5, 9.5], '720p60': [4, 8, 15], '1080p30': [6, 12, 22], '1080p60': [8, 16, 30],
};
/** The general choice. Automatic goes from one level to another with the connection, starting in the middle. */
export const LEVELS = { auto: 'Automático', low: 'Baixo', medium: 'Médio', high: 'Alto' };

/** The number set by hand for a quality when streaming, or undefined. It is kept for that quality only. */
export const handmade = (quality) => store.get('bitrate')?.[quality];
export function setHandmade(quality, mbps) {
  const all = { ...store.get('bitrate') };
  if (mbps > 0) all[quality] = Math.min(Math.max(mbps, MIN_BITRATE), MAX_BITRATE);
  else delete all[quality];
  store.set('bitrate', all);
}

/** What a quality may use, in Mbps: one value, or the steps of the automatic level, from the lowest to the highest. */
export function bitrates(quality, level, mine = handmade(quality)) {
  if (mine > 0) return [mine];
  const all = BITRATE[quality];
  return level === 'auto' ? all : [all[['low', 'medium', 'high'].indexOf(level)] ?? all[1]];
}

/** What the engine needs to know about the quality and the network. */
export function sending(wanted, limits) {
  const quality = capQuality(wanted, limits.maxSend);
  const levels = bitrates(quality, limits.level).map((v) => Math.round(v * 1000));
  return { quality, levels, bitrate: levels.at(-1), upload: Math.round(limits.uploadMbps * 1000) };
}

/** What a stream asks from the connection of whoever streams, in words. */
export function uploadText(steps, people = 0) {
  const top = steps.at(-1);
  const mbps = (v) => `${String(Math.round(v * 10) / 10).replace('.', ',')} Mbps`;
  return `Usa até ${mbps(top)} de upload por espectador${people > 1 ? `, e ${mbps(top * people)} com as ${people} pessoas da sala` : ''}.`; // english-ok
}

/** How much work each one gives to the computer: pixels per second. */
export const effort = (quality) => {
  const [height, fps] = quality.split('p').map(Number);
  return height * height * fps;
};

/** 720p60 → 720p 60 FPS */
export const label = (quality) => String(quality).replace(/^(\d+p)(\d+)$/, '$1 $2 FPS');

export const CUSTOM = 'custom';
/** Zero is "no limit". */
export const MODES = {
  auto: { name: 'Automático', text: 'Até 1080p 60 FPS. Avisa acima de 30% de CPU ou 1 GB de RAM.', limits: { memMB: 1000, cpuPct: 30, cores: 0, gpu: true, maxSend: '1080p60', maxWatch: 'normal', uploadMbps: 0, level: 'auto' } },
  light: { name: 'Leve', text: 'Até 720p 30 FPS. Avisa acima de 10% de CPU ou 600 MB de RAM. Assiste em 480p.', limits: { memMB: 600, cpuPct: 10, cores: 0, gpu: true, maxSend: '720p30', maxWatch: '480p30', uploadMbps: 0, level: 'low' } },
  quality: { name: 'Qualidade', text: 'Até 1080p 60 FPS. Avisa acima de 60% de CPU ou 2 GB de RAM.', limits: { memMB: 2000, cpuPct: 60, cores: 0, gpu: true, maxSend: '1080p60', maxWatch: 'normal', uploadMbps: 0, level: 'high' } },
};

/** The safe minimum of each limit, taken from the measurements (docs/performance.md). */
export const MINIMUM = { memMB: 450, cpuPct: 4, cores: 1, uploadMbps: 1.5 };
/** The lowest and the highest bitrate set by hand, the same as the engine's (engine/internal/media/quality.go). */
export const MIN_BITRATE = 0.5;
export const MAX_BITRATE = 50;

/** The level of the bitrate is apart: it can change in any profile. */
const same = (a, b) => Object.keys(b).every((k) => k === 'level' || a[k] === b[k]);

/** Only what exists gets in, with the right type and above the minimum. */
function clean(saved) {
  const limits = { ...MODES.auto.limits };
  for (const [k, v] of Object.entries(saved ?? {})) if (k in limits && typeof v === typeof limits[k]) limits[k] = v;
  for (const [k, min] of Object.entries(MINIMUM)) if (limits[k] > 0 && limits[k] < min) limits[k] = min;
  if (!(limits.level in LEVELS)) limits.level = 'auto';
  // Up to 0.7 there was a single number for every quality, and 720p 60 was the usual one.
  if (saved?.bitrateMbps > 0 && !saved.level) limits.level = Object.keys(LEVELS)[1 + BITRATE['720p60'].reduce((best, v, i, all) => (Math.abs(v - saved.bitrateMbps) < Math.abs(all[best] - saved.bitrateMbps) ? i : best), 0)];
  if (!QUALITIES.includes(limits.maxSend)) limits.maxSend = MODES.auto.limits.maxSend;
  if (limits.maxWatch === 'light') limits.maxWatch = '480p30'; // Up to 0.6, the only choice besides the original.
  if (!QUALITIES.includes(limits.maxWatch)) limits.maxWatch = 'normal';
  return limits;
}

/** The chosen profile and its limits. */
export function current() {
  const saved = store.get('performance');
  if (saved?.mode in MODES) return { mode: saved.mode, limits: { ...MODES[saved.mode].limits, ...(saved.level in LEVELS && { level: saved.level }) } };
  if (saved?.mode === CUSTOM) return { mode: CUSTOM, limits: clean(store.get(CUSTOM)) };
  if (!saved) return { mode: 'auto', limits: { ...MODES.auto.limits } };
  // Up to 0.4.0 only the limits were kept. The Balanced profile, which no longer exists, becomes Automatic.
  const limits = clean(saved);
  const mode = modeOf(limits);
  if (mode) return { mode, limits };
  if (saved.memMB === 800 && saved.cpuPct === 20 && saved.maxSend === '720p60') return { mode: 'auto', limits: { ...MODES.auto.limits } };
  return { mode: CUSTOM, limits };
}

export const load = () => current().limits;

export function save(mode, limits) {
  if (mode === CUSTOM) store.set(CUSTOM, limits);
  store.set('performance', mode === CUSTOM ? { mode } : { mode, level: limits.level });
}

/** The last values of Custom, or null if the person never touched it. */
export const custom = () => (store.get(CUSTOM) ? clean(store.get(CUSTOM)) : null);

/** The ready-made profile that has exactly these limits, or null. */
export const modeOf = (limits) => Object.keys(MODES).find((m) => same(limits, MODES[m].limits)) ?? null;

/** The choices to watch: the one of the stream, or a lower one. On the page of the browser it is kept apart. */
export const WATCH = [['normal', 'Original'], ...QUALITIES.toReversed().map((q) => [q, label(q)])]; // english-ok
export const watchPick = () => (globalThis.ghostseat ? load().maxWatch : store.get('watch') ?? 'normal');
export const setWatchPick = (v) => store.set('watch', v);

/** The chosen one, or the highest allowed. */
export const capQuality = (wanted, max) => (QUALITIES.indexOf(wanted) > QUALITIES.indexOf(max) ? max : wanted);

/** The effect of each tight choice: [is it true now?, the sentence]. Always the same lines, in the same order. */
export function effect({ uploadMbps, cpuPct, gpu, memMB }) {
  return [
    [uploadMbps > 0 && uploadMbps < 4, `Com ${String(uploadMbps).replace('.', ',')} Mbps de upload, 720p 60 FPS fica abaixo do nível Baixo.`],
    [cpuPct > 0 && cpuPct < 8, 'Abaixo de 8% de CPU, o aviso pode aparecer em qualquer transmissão.'],
    [!gpu, 'Sem aceleração de hardware, o máximo é 720p 30 FPS.'],
    [memMB > 0 && memMB < 550, 'Abaixo de 550 MB de RAM, o aviso pode aparecer ao assistir a duas transmissões.'],
  ];
}
