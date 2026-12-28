// Gathers the measurements of the whole app, decides if it has to reduce (governor.mjs) and applies it. Only in the
// app: a browser page has no way to measure.
import { Frames, Governor } from './governor.mjs';
import { log } from './log.mjs';
import { capQuality, load } from './settings.mjs';

const bridge = globalThis.ghostseat;

/** Events: `usage` (new readings) and `change` (it reduced or gave back). */
export class Resources extends EventTarget {
  #governor = new Governor();
  #frames = new Frames();
  #publisher;
  #camera;
  #watching;
  #off;
  #applied = '';

  constructor({ publisher, camera, watching }) {
    super();
    this.#publisher = publisher;
    this.#camera = camera;
    this.#watching = watching;
    this.limits = load();
    this.usage = { cpu: 0, memMB: 0 };
    this.plan = { effects: true, camera: true, watching: true, quality: null };
    this.#off = bridge.onUsage((u) => this.#measure(u));
    bridge.watchUsage(true);
  }

  get cause() {
    return this.#governor.level > 0 ? this.#governor.cause : null;
  }

  /** Whoever watches asks for the light version: by choice in the settings or for lack of resources. */
  get light() {
    return !this.plan.watching;
  }

  setLimits(limits) {
    this.limits = limits;
    this.#apply();
    this.dispatchEvent(new CustomEvent('change'));
  }

  #measure({ app, system }) {
    const engine = this.#publisher.usage ?? { cpu: 0, memMB: 0 };
    this.usage = { cpu: app.cpu + engine.cpu, memMB: app.memMB + engine.memMB };
    const live = this.#publisher.status === 'live';
    const steps = this.#steps();
    const sample = { usage: this.usage, system, limits: this.limits };
    if (this.#frames.step({ fps: live ? this.#publisher.fps : -1, wantFps: live && !this.#publisher.settling ? this.#publisher.info.fps : 0 })) {
      log('resources', `frames missing: ${this.#publisher.fps.toFixed(0)} of ${this.#publisher.info.fps}; use ${this.usage.cpu.toFixed(1)}%, computer ${system.cpu.toFixed(0)}%`);
      this.dispatchEvent(new CustomEvent('frames'));
    }
    if (this.#governor.step(performance.now(), sample, steps)) {
      this.#apply();
      log('resources', `level ${this.#governor.level}${this.cause ? ` for ${this.cause}` : ''}: ${JSON.stringify(this.plan)}; use ${this.usage.cpu.toFixed(1)}% and ${this.usage.memMB} MB; computer ${system.cpu.toFixed(0)}%`);
      this.dispatchEvent(new CustomEvent('change'));
    }
    this.dispatchEvent(new CustomEvent('usage'));
  }

  #steps() {
    const live = this.#publisher.status === 'live' && this.#publisher.source !== 'test';
    return Governor.steps({ camera: this.#camera.on, watching: this.#watching(), quality: live ? this.#wanted() : null });
  }

  /** The quality the person chose, within the maximum of the settings. */
  #wanted() {
    return capQuality(this.#publisher.quality, this.limits.maxSend);
  }

  #apply() {
    this.plan = this.#governor.plan(this.#steps(), this.#wanted());
    if (this.plan.effects) delete document.documentElement.dataset.effects;
    else document.documentElement.dataset.effects = 'less';
    if (this.#publisher.status !== 'live') return;
    const next = { quality: this.plan.quality, upload: Math.round(this.limits.uploadMbps * 1000), bitrate: Math.round(this.limits.bitrateMbps * 1000), reduced: this.plan.quality !== this.#publisher.quality };
    if (JSON.stringify(next) === this.#applied) return;
    this.#applied = JSON.stringify(next);
    this.#publisher.tune(next);
  }

  /** The person asked for another quality in the middle of the stream. */
  choose(quality) {
    this.#publisher.quality = quality;
    this.#apply();
  }

  /** A new stream starts at the quality that fits now. */
  starting() {
    this.plan = this.#governor.plan(this.#steps(), this.#wanted());
    this.#applied = '';
  }

  close() {
    this.#off();
    bridge.watchUsage(false);
    delete document.documentElement.dataset.effects;
  }
}
