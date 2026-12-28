// When resources run short, reduces little by little, and gives back when there is room. Pure logic: the caller
// passes the time and the measurements, and applies what comes out of here.
import { QUALITIES } from './settings.mjs';

/** Bad readings in a row until reducing, one every 2 seconds. */
const BAD = 3;
/** The same, until warning about missing frames. Longer: opening a game takes some for a few seconds, on any card. */
const BAD_FRAMES = 5;
const CALM_FIRST = 45_000;
const CALM_MAX = 5 * 60_000;

/** Which qualities come below the chosen one: first the size of the picture, last the frames. */
export function ladder(quality) {
  const start = { '1080p60': ['720p60', '480p60', '480p30'], '1080p30': ['720p30', '480p30'], '720p60': ['480p60', '480p30'], '480p60': ['480p30'], '720p30': ['480p30'], '360p60': ['360p30'] };
  return start[quality] ?? [];
}

/** One step lighter, for the button of the warning: first half of the frames, then a smaller picture. */
export function lighter(quality) {
  const next = quality.endsWith('p60') ? quality.replace('p60', 'p30') : { '1080p30': '720p30', '720p30': '480p30', '480p30': '360p30' }[quality];
  return QUALITIES.includes(next) ? next : null;
}

/**
 * Frames are missing: the graphics card does not get to them in time, almost always because a game fills it. Nothing is
 * reduced for this. A smaller picture waits in the same line behind the game, and the choice belongs to the person.
 */
export class Frames {
  #bad = 0;

  /** True at the moment it becomes worth a warning. */
  step({ fps, wantFps }) {
    if (!(wantFps > 0 && fps >= 0)) return false;
    this.#bad = fps < wantFps * 0.85 ? this.#bad + 1 : 0;
    return this.#bad === BAD_FRAMES;
  }
}

/** Where the pressure comes from. Without pressure, null. */
export function pressure({ usage, system, limits }) {
  if (limits.memMB > 0 && usage.memMB > limits.memMB) return 'memory';
  if (system.freeMemMB > 0 && system.freeMemMB < 300) return 'memory';
  if (limits.cpuPct > 0 && usage.cpu > limits.cpuPct) return 'cpu';
  // The whole computer at its limit: the game needs more than we do.
  if (system.cpu > 95 && usage.cpu > 3) return 'cpu';
  return null;
}

/** Is there room to give one step back? A little below the limit, so it does not go back and forth. */
function slack({ usage, system, limits }) {
  return !(limits.memMB > 0 && usage.memMB > limits.memMB * 0.85) && !(limits.cpuPct > 0 && usage.cpu > limits.cpuPct * 0.7) && system.cpu < 85;
}

export class Governor {
  #bad = 0;
  #changedAt = -Infinity;
  #calm = CALM_FIRST;
  #raised = false;

  constructor() {
    this.level = 0;
    this.cause = null;
  }

  /** The steps possible now, in order: effects, camera, light version when watching, picture, frames. */
  static steps({ camera, watching, quality }) {
    return ['effects', ...(camera ? ['camera'] : []), ...(watching ? ['watching'] : []), ...ladder(quality)];
  }

  /** True when the level changed. */
  step(now, sample, steps) {
    if (this.level > steps.length) this.level = steps.length;
    const cause = pressure(sample);
    if (cause) {
      this.#bad++;
      if (this.#bad < BAD || this.level >= steps.length) return false;
      // It got worse right after giving back: wait longer before the next try.
      if (this.#raised && now - this.#changedAt < 30_000) this.#calm = Math.min(this.#calm * 2, CALM_MAX);
      this.#raised = false;
      this.#bad = 0;
      this.#changedAt = now;
      this.cause = cause;
      this.level++;
      return true;
    }
    this.#bad = 0;
    if (this.level === 0 || now - this.#changedAt < this.#calm || !slack(sample)) return false;
    this.#changedAt = now;
    this.#raised = true;
    this.level--;
    if (this.level === 0) this.cause = null;
    return true;
  }

  /** What to apply at the current level. */
  plan(steps, quality) {
    const on = steps.slice(0, this.level);
    return {
      effects: !on.includes('effects'),
      camera: !on.includes('camera'),
      watching: !on.includes('watching'),
      quality: on.filter((s) => QUALITIES.includes(s)).at(-1) ?? quality,
    };
  }
}
