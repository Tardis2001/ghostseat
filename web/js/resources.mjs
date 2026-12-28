// Gathers the measurements of the whole app and says when the computer runs short (strain.mjs). It never reduces
// anything by itself. Only in the app: a browser page has no way to measure.
import { log } from './log.mjs';
import { capQuality, load } from './settings.mjs';
import { Strain } from './strain.mjs';

const bridge = globalThis.ghostseat;

/** Events: `usage` (new readings) and `short` (worth a warning; `detail` is the cause). */
export class Resources extends EventTarget {
  #strain = new Strain();
  #publisher;
  #off;
  #applied = '';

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

  /** A new stream: it already has the choices of now. */
  starting() {
    this.#applied = '';
  }

  #measure({ app, system }) {
    const { status, fps, info, settling } = this.#publisher;
    const engine = this.#publisher.usage ?? { cpu: 0, memMB: 0 };
    this.usage = { cpu: app.cpu + engine.cpu, memMB: app.memMB + engine.memMB };
    const live = status === 'live';
    for (const cause of this.#strain.step({ usage: this.usage, system, limits: this.limits, fps: live ? fps : -1, wantFps: live && !settling ? info.fps : 0 })) {
      log('resources', `short of ${cause}: ${live ? `${Math.round(fps)} of ${info.fps} fps; ` : ''}use ${this.usage.cpu.toFixed(1)}% and ${this.usage.memMB} MB; computer ${system.cpu.toFixed(0)}%, ${system.freeMemMB} MB free`);
      this.dispatchEvent(new CustomEvent('short', { detail: cause }));
    }
    this.dispatchEvent(new CustomEvent('usage'));
  }

  #apply() {
    if (this.#publisher.status !== 'live') return;
    const { quality, limits } = this;
    const next = { quality, upload: Math.round(limits.uploadMbps * 1000), bitrate: Math.round(limits.bitrateMbps * 1000), reduced: quality !== this.#publisher.quality };
    if (JSON.stringify(next) === this.#applied) return;
    this.#applied = JSON.stringify(next);
    this.#publisher.tune(next);
  }

  close() {
    this.#off();
    bridge.watchUsage(false);
  }
}
