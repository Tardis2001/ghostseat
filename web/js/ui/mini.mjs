// A janelinha: o aplicativo inteiro encolhe, com a sala toda dentro, e fica por cima das outras janelas, no canto superior direito do
// Discord. É a mesma janela de sempre, então continua de fora da própria transmissão, como já era.
import { store, toast } from './dom.mjs';

const bridge = globalThis.ghostseat;
/** Longe do canto o bastante para não tampar os botões de cima do Discord. */
const START = { w: 440, h: 300, dx: 14, dy: 58 };
const SAVED = 'janelinha-sala';

/** `float` pede ao motor; `onChange(ligada)` arruma a sala. */
export class Mini {
  #float;
  #onChange;
  #busy = false;
  #back = null;
  #placed = null;

  static available = !!bridge?.mini;

  constructor(float, onChange) {
    this.#float = float;
    this.#onChange = onChange;
    this.on = false;
  }

  async toggle(want = !this.on) {
    if (this.#busy || want === this.on) return;
    this.#busy = true;
    try {
      await (want ? this.#open() : this.#close());
    } finally {
      this.#busy = false;
    }
  }

  async #open() {
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    const at = { ...START, ...store.get(SAVED) };
    this.on = true;
    this.#onChange(true);
    await bridge.mini({ on: true, w: at.w, h: at.h });
    const r = await this.#float({ on: true, w: at.w, h: at.h, dx: at.dx, dy: at.dy });
    this.#back = r.was ?? null;
    this.#placed = r.done;
    if (!r.done) {
      await bridge.mini({ on: true, place: true, ...at, anchor: r.anchor });
      // Fora do KDE, o Wayland não deixa um programa se pôr por cima.
      if (bridge.platform === 'linux') toast('Para manter a janela na frente, clique com o botão direito na barra de título e ative a opção de sempre no topo.');
    }
  }

  async #close() {
    // Guarda onde a pessoa deixou, em relação ao Discord, para a próxima vez abrir igual.
    let last = null;
    if (this.#placed) {
      const { was, anchor } = await this.#float({ on: false, back: this.#back });
      if (was && anchor) last = { w: was.w, h: was.h, dx: anchor.x + anchor.w - was.x - was.w, dy: was.y - anchor.y };
    }
    const moved = await bridge.mini({ on: false });
    store.set(SAVED, last ?? moved ?? store.get(SAVED));
    this.on = false;
    this.#onChange(false);
  }

  /** Arrastar o canto de baixo muda o tamanho. O de cima não sai do lugar. */
  grip(el) {
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      const [w, h] = [innerWidth - e.clientX, innerHeight - e.clientY];
      let next = 0;
      const move = (m) => {
        cancelAnimationFrame(next);
        next = requestAnimationFrame(() => bridge.miniSize(Math.round(m.clientX + w), Math.round(m.clientY + h)));
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('lostpointercapture', () => el.removeEventListener('pointermove', move), { once: true });
    });
  }
}
