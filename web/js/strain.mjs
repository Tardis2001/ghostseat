// When the computer runs short, the app says so and changes nothing: the choice belongs to the person. Pure logic: the
// caller passes the measurements, one every 2 seconds, and shows what comes out of here.
import { QUALITIES } from './settings.mjs';

/** Bad readings in a row until warning. Missing frames wait longer: opening a game takes some for a few seconds. */
const BAD = { frames: 5, cpu: 3, computer: 3, memory: 3, full: 3 };

/** One step lighter, for the button of the warning: first half of the frames, then a smaller picture. */
export function lighter(quality) {
  const next = quality.endsWith('p60') ? quality.replace('p60', 'p30') : { '1080p30': '720p30', '720p30': '480p30', '480p30': '360p30' }[quality];
  return QUALITIES.includes(next) ? next : null;
}

/**
 * What is short now:
 * - `frames`: the graphics card does not get to them in time, almost always because a game fills it.
 * - `cpu` and `memory`: the app went over what the person set.
 * - `computer` and `full`: the whole computer has no CPU or no memory left.
 */
export function short({ usage, system, fps, wantFps, limits }) {
  const out = [];
  if (wantFps > 0 && fps >= 0 && fps < wantFps * 0.85) out.push('frames');
  if (system.freeMemMB > 0 && system.freeMemMB < 300) out.push('full');
  else if (limits.memMB > 0 && usage.memMB > limits.memMB) out.push('memory');
  if (system.cpu > 95 && usage.cpu > 3) out.push('computer');
  else if (limits.cpuPct > 0 && usage.cpu > limits.cpuPct) out.push('cpu');
  return out;
}

export class Strain {
  #bad = {};

  /** What became worth a warning with this reading. While it lasts, it does not repeat. */
  step(sample) {
    const now = short(sample);
    for (const cause of Object.keys(BAD)) this.#bad[cause] = now.includes(cause) ? (this.#bad[cause] ?? 0) + 1 : 0;
    return now.filter((cause) => this.#bad[cause] === BAD[cause]);
  }
}
