// The performance settings. A profile is only a ready-made set of the same limits in Advanced: there are not two
// systems. Touching any limit becomes the Custom profile, which is kept.
import { store } from './ui/dom.mjs';
import { number, tr } from './i18n.mjs';

/** From the lightest to the heaviest. */
export const HEIGHTS = [360, 480, 720, 1080];
export const QUALITIES = HEIGHTS.flatMap((h) => [`${h}p30`, `${h}p60`]);
/**
 * The bitrate of each quality, per viewer, in Mbps: low, medium and high. Low is the engine's own
 * (engine/internal/media/quality.go).
 */
export const BITRATE = {
  '360p30': [1, 2, 3.5], '360p60': [1.5, 3, 5], '480p30': [2, 3.5, 6.5], '480p60': [3, 5.5, 10],
  '720p30': [4, 7, 13], '720p60': [6, 11, 20], '1080p30': [9, 16, 30], '1080p60': [12, 22, 40],
};
/** The general choice. Automatic goes from one level to another with the connection, starting in the middle. */
export const LEVELS = { auto: tr`Automático`, low: tr`Baixo`, medium: tr`Médio`, high: tr`Alto` };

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
  const mbps = (v) => `${number(v)} Mbps`;
  const each = tr`Usa até ${mbps(top)} de upload por espectador`;
  return people > 1 ? tr`${each}, e ${mbps(top * people)} com as ${people} pessoas da sala.` : `${each}.`;
}

/** How much work each one gives to the computer: pixels per second. */
export const effort = (quality) => {
  const [height, fps] = quality.split('p').map(Number);
  return height * height * fps;
};

/** 720p60 → 720p 60 FPS */
export const label = (quality) => String(quality).replace(/^(\d+p)(\d+)$/, '$1 $2 FPS');

export const CUSTOM = 'custom';
/**
 * How much of the computer the app may use, from the least to the most. Zero is "no limit". These are only about the
 * computer: the bitrate, the upload, the quality to watch and the graphics card are apart (FREE), and neither side changes the other.
 */
export const MODES = {
  light: { name: tr`Economia`, text: tr`Até 720p 30 FPS. Avisa acima de 10% de CPU ou 600 MB de RAM.`, limits: { memMB: 600, cpuPct: 10, cores: 0, maxSend: '720p30' } },
  auto: { name: tr`Equilíbrio`, text: tr`Até 1080p 60 FPS. Avisa acima de 30% de CPU ou 1 GB de RAM.`, limits: { memMB: 1000, cpuPct: 30, cores: 0, maxSend: '1080p60' } },
  quality: { name: tr`Desempenho`, text: tr`Até 1080p 60 FPS. Avisa acima de 60% de CPU ou 2 GB de RAM.`, limits: { memMB: 2000, cpuPct: 60, cores: 0, maxSend: '1080p60' } },
};
const FREE = { level: 'auto', uploadMbps: 0, maxWatch: 'normal', gpu: true };
/** Up to 0.7 the profile chose these too. Whoever had one keeps what it did. */
const BEFORE = { light: { level: 'low', maxWatch: '480p30' }, quality: { level: 'high' } };
const COMPUTER = Object.keys(MODES.auto.limits);

/** The safe minimum of each limit, taken from the measurements (docs/performance.md). */
export const MINIMUM = { memMB: 450, cpuPct: 4, cores: 1, uploadMbps: 1.5 };
/** The lowest and the highest bitrate set by hand, the same as the engine's (engine/internal/media/quality.go). */
export const MIN_BITRATE = 0.5;
export const MAX_BITRATE = 50;

const only = (keys, from) => Object.fromEntries(keys.filter((k) => from?.[k] !== undefined).map((k) => [k, from[k]]));

/** Only what exists gets in, with the right type and above the minimum. */
function clean(saved) {
  const limits = { ...MODES.auto.limits, ...FREE };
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

/** The chosen use of the computer, and everything that was chosen. */
export function current() {
  const saved = store.get('performance');
  const old = saved?.mode === CUSTOM ? store.get(CUSTOM) : null;
  // Up to 0.4.0 only the limits were kept, without a name.
  if (saved && !saved.mode) {
    const limits = clean(saved);
    const balanced = saved.memMB === 800 && saved.cpuPct === 20 && saved.maxSend === '720p60'; // A profile that is gone.
    const mode = balanced ? 'auto' : modeOf(limits) ?? CUSTOM;
    return { mode, limits: balanced ? { ...clean({}) } : { ...limits, ...(!saved.bitrateMbps && BEFORE[mode]) } };
  }
  const mode = saved?.mode in MODES || saved?.mode === CUSTOM ? saved.mode : 'auto';
  const computer = mode === CUSTOM ? only(COMPUTER, store.get(CUSTOM)) : MODES[mode].limits;
  return { mode, limits: clean({ ...only([...Object.keys(FREE), 'bitrateMbps'], old), ...BEFORE[mode], ...saved, ...computer }) };
}

export const load = () => current().limits;

export function save(mode, limits) {
  if (mode === CUSTOM) store.set(CUSTOM, only(COMPUTER, limits));
  store.set('performance', { mode, ...only(Object.keys(FREE), limits) });
}

/** The ready-made choice that has exactly these limits of the computer, or null. */
export const modeOf = (limits) => Object.keys(MODES).find((m) => COMPUTER.every((k) => limits[k] === MODES[m].limits[k])) ?? null;

/** The choices to watch: the one of the stream, or a lower one. On the page of the browser it is kept apart. */
export const WATCH = [['normal', tr`Original`], ...QUALITIES.toReversed().map((q) => [q, label(q)])]; // english-ok
export const watchPick = () => (globalThis.ghostseat ? load().maxWatch : store.get('watch') ?? 'normal');
export const setWatchPick = (v) => store.set('watch', v);

/** What a viewer may ask for below what is being streamed, `{ h, fps }`, from the highest. The same rule as the engine. */
export const below = (screen) => QUALITIES.toReversed().filter((q) => {
  const [height, fps] = q.split('p').map(Number);
  return fps <= screen.fps + 1 && (height < screen.h || (height === screen.h && fps < screen.fps - 1)); // 59.94 Hz is 60.
});

/** The chosen one, or the highest allowed. */
export const capQuality = (wanted, max) => (QUALITIES.indexOf(wanted) > QUALITIES.indexOf(max) ? max : wanted);

/** What gets in the way of a stream, for the share dialog, or an empty text. `steps` are the bitrates of the choice. */
export function hindrance({ gpu, maxSend, uploadMbps }, steps) {
  const top = capQuality(maxSend, gpu ? '1080p60' : '720p30');
  const parts = [];
  if (top !== '1080p60') parts.push(gpu ? tr`Os limites do computador permitem até ${label(top)}.` : tr`A aceleração de hardware desligada permite até ${label(top)}.`);
  if (uploadMbps > 0 && uploadMbps < steps.at(-1)) parts.push(tr`O limite de upload é de ${number(uploadMbps)} Mbps.`);
  return parts.length ? `${parts.join(' ')} ${tr`Mude nas configurações.`}` : '';
}

/** The effect of each tight limit of the computer: [is it true now?, the sentence]. Always the same lines, in order. */
export function effect({ cpuPct, gpu, memMB, maxSend }) {
  return [
    [cpuPct > 0 && cpuPct < 8, tr`Abaixo de 8% de CPU, o aviso pode aparecer em qualquer transmissão.`],
    [memMB > 0 && memMB < 550, tr`Abaixo de 550 MB de RAM, o aviso pode aparecer ao assistir a duas transmissões.`],
    [!gpu, tr`Sem aceleração de hardware, a transmissão fica em até 720p 30 FPS.`],
    [gpu && maxSend !== '1080p60', tr`A transmissão fica em até ${label(maxSend)}.`],
  ];
}
