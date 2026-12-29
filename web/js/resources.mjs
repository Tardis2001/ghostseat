// Gathers the measurements of the whole app and says when the computer runs short (strain.mjs). It never reduces
// anything by itself. Only in the app: a browser page has no way to measure.
import { log } from './log.mjs';
import { capQuality, load, sending } from './settings.mjs';
import { Strain } from './strain.mjs';

const bridge = globalThis.ghostseat;

/** Events: `usage` (new readings) and `short` (worth a warning; `detail` is the cause). */
export class Resources extends EventTarget {
  #strain = new Strain();
  #publisher;
  #off;

  constructor({ publisher }) {
    super();
    this.#publisher = publisher;
    this.limits = load();
    this.usage = { cpu: 0, memMB: 0 };
    this.#off = bridge.onUsage((u) => this.#measure(u));
    bridge.watchUsage(true);
  }

  /** The quality the person chose, within the maximum of the settings. */
  get quality() {
    return capQuality(this.#publisher.quality, this.limits.maxSend);
  }

  setLimits(limits) {
    this.limits = limits;
    this.#apply();
  }

  /** The person asked for another quality in the middle of the stream. */
  choose(quality) {
    this.#publisher.quality = quality;
    this.#apply();
  }

  #measure({ app, system }) {
    const { status, fps, want, info, settling } = this.#publisher;
    const engine = this.#publisher.usage ?? { cpu: 0, memMB: 0 };
    this.usage = { cpu: app.cpu + engine.cpu, memMB: app.memMB + engine.memMB };
    const live = status === 'live';
    // The last notice stays on screen. When several come in the same reading, that is the first cause, which weighs most.
    for (const cause of this.#strain.step({ usage: this.usage, system, limits: this.limits, fps: live ? fps : -1, wantFps: live && !settling ? want || info.fps : 0 }).reverse()) {
      log('resources', `short of ${cause}: ${live ? `${Math.round(fps)} of ${Math.round(want || info.fps)} fps; ` : ''}use ${this.usage.cpu.toFixed(1)}% and ${this.usage.memMB} MB; computer ${system.cpu.toFixed(0)}%, ${system.freeMemMB} MB free`);
      this.dispatchEvent(new CustomEvent('short', { detail: cause }));
    }
    this.dispatchEvent(new CustomEvent('usage'));
  }

  #apply() {
    this.#publisher.tune(sending(this.#publisher.quality, this.limits));
  }

  close() {
    this.#off();
    bridge.watchUsage(false);
  }
}
