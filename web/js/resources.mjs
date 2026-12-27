// Junta as medidas do aplicativo inteiro, decide se é preciso reduzir (governor.mjs) e aplica. Só no
// aplicativo: numa página do navegador não há como medir.
import { Governor } from './governor.mjs';
import { log } from './log.mjs';
import { capQuality, load } from './settings.mjs';

const bridge = globalThis.ghostseat;

/** Eventos: `usage` (medidas novas) e `change` (reduziu ou devolveu). */
export class Resources extends EventTarget {
  #governor = new Governor();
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

  /** Quem assiste pede a versão leve: por escolha nas configurações ou por aperto. */
  get light() {
    return this.limits.maxWatch === 'leve' || !this.plan.watching;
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
    const sample = { usage: this.usage, system, limits: this.limits, fps: live ? this.#publisher.fps : -1, wantFps: live && !this.#publisher.settling ? this.#publisher.info.fps : 0 };
    if (this.#governor.step(performance.now(), sample, steps)) {
      this.#apply();
      log('recursos', `nível ${this.#governor.level}${this.cause ? ` por ${this.cause}` : ''}: ${JSON.stringify(this.plan)}; uso ${this.usage.cpu.toFixed(1)}% e ${this.usage.memMB} MB; computador ${system.cpu.toFixed(0)}%`);
      this.dispatchEvent(new CustomEvent('change'));
    }
    this.dispatchEvent(new CustomEvent('usage'));
  }

  #steps() {
    const live = this.#publisher.status === 'live' && this.#publisher.source !== 'test';
    return Governor.steps({ camera: this.#camera.on, watching: this.#watching(), quality: live ? this.#wanted() : null });
  }

  /** A qualidade que a pessoa escolheu, dentro do máximo das configurações. */
  #wanted() {
    return capQuality(this.#publisher.quality, this.limits.maxSend);
  }

  #apply() {
    this.plan = this.#governor.plan(this.#steps(), this.#wanted());
    if (this.plan.effects) delete document.documentElement.dataset.efeitos;
    else document.documentElement.dataset.efeitos = 'menos';
    if (this.#publisher.status !== 'live') return;
    const next = { quality: this.plan.quality, upload: Math.round(this.limits.uploadMbps * 1000), bitrate: Math.round(this.limits.bitrateMbps * 1000), reduced: this.plan.quality !== this.#publisher.quality };
    if (JSON.stringify(next) === this.#applied) return;
    this.#applied = JSON.stringify(next);
    this.#publisher.tune(next);
  }

  /** Uma transmissão nova começa na qualidade que cabe agora. */
  starting() {
    this.plan = this.#governor.plan(this.#steps(), this.#wanted());
    this.#applied = '';
  }

  close() {
    this.#off();
    bridge.watchUsage(false);
    delete document.documentElement.dataset.efeitos;
  }
}
