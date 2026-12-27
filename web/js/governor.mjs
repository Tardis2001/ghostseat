// Quando falta recurso, reduz aos poucos, e devolve quando sobra. Lógica pura: quem chama passa o
// tempo e as medidas, e aplica o que sair daqui.
import { QUALITIES } from './settings.mjs';

/** Medidas seguidas ruins até reduzir: 3 leituras de 2 segundos. */
const BAD = 3;
const CALM_FIRST = 45_000;
const CALM_MAX = 5 * 60_000;

/** Quais qualidades vêm abaixo da escolhida: primeiro o tamanho da imagem, por último os quadros. */
export function ladder(quality) {
  const start = { '1080p60': ['720p60', '480p60', '480p30'], '720p60': ['480p60', '480p30'], '480p60': ['480p30'], '720p30': ['480p30'] };
  return start[quality] ?? [];
}

/** De onde vem o aperto. Sem aperto, null. */
export function pressure({ usage, system, fps, wantFps, limits }) {
  if (wantFps > 0 && fps >= 0 && fps < wantFps * 0.85) return 'placa';
  if (limits.memMB > 0 && usage.memMB > limits.memMB) return 'memoria';
  if (system.freeMemMB > 0 && system.freeMemMB < 300) return 'memoria';
  if (limits.cpuPct > 0 && usage.cpu > limits.cpuPct) return 'processador';
  // O computador inteiro no limite: o jogo precisa mais do que nós.
  if (system.cpu > 95 && usage.cpu > 3) return 'processador';
  return null;
}

/** Já há folga para devolver um passo? Um pouco abaixo do limite, para não ficar alternando. */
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

  /** Os passos possíveis agora, na ordem: efeitos, câmera, versão leve ao assistir, imagem, quadros. */
  static steps({ camera, watching, quality }) {
    return ['efeitos', ...(camera ? ['camera'] : []), ...(watching ? ['assistir'] : []), ...ladder(quality)];
  }

  /** Verdadeiro quando o nível mudou. */
  step(now, sample, steps) {
    if (this.level > steps.length) this.level = steps.length;
    const cause = pressure(sample);
    if (cause) {
      this.#bad++;
      if (this.#bad < BAD || this.level >= steps.length) return false;
      // Piorou logo depois de devolver: espera mais antes da próxima tentativa.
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

  /** O que aplicar no nível atual. */
  plan(steps, quality) {
    const on = steps.slice(0, this.level);
    return {
      effects: !on.includes('efeitos'),
      camera: !on.includes('camera'),
      watching: !on.includes('assistir'),
      quality: on.filter((s) => QUALITIES.includes(s)).at(-1) ?? quality,
    };
  }
}
