// The floating window: the whole app shrinks, with the entire room inside, and stays on top of the others, at the top right corner of
// Discord. It is the same window as always, so it stays out of the person's own stream, as it already did.
import { store, toast } from './dom.mjs';

const bridge = globalThis.ghostseat;
/** Far enough from the corner not to cover Discord's top buttons. */
const START = { w: 440, h: 300, dx: 14, dy: 58 };
const SAVED = 'janelinha-sala';

/** `float` asks the engine. `onChange(on)` arranges the room. */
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
      // Outside KDE, Wayland does not let a program put itself on top.
      if (bridge.platform === 'linux') toast('Para manter a janela na frente, clique com o botão direito na barra de título e ative a opção de sempre no topo.');
    }
  }

  async #close() {
    // Keeps where the person left it, relative to Discord, so the next time it opens the same way.
    let last = null;
    if (this.#placed) {
      const { was, anchor } = await this.#float({ on: false, back: this.#back });
      if (was && anchor) last = { w: was.w, h: was.h, dx: anchor.x + anchor.w - was.x - was.w, dy: was.y - anchor.y };
    }
    const moved = await bridge.mini({ on: false });
    store.set(SAVED, last ?? moved ?? store.get(SAVED));
    this.on = false;
    this.#onChange(false);
    if (this.#placed) await this.#settle();
  }

  /**
   * The window grows back in its own time, and on a busy computer it may do so after KWin moved it, and end up
   * somewhere else. Checks where it is and asks again until it stays.
   */
  async #settle() {
    for (let i = 0; i < 5 && this.#back; i++) {
      await new Promise((r) => setTimeout(r, 200));
      const { was, done } = await this.#float({ on: false, back: this.#back });
      if (!done || !was || ['x', 'y', 'w', 'h'].every((k) => Math.abs(was[k] - this.#back[k]) <= 2)) return;
    }
  }

  /** Dragging the bottom corner changes the size. The top one does not move. */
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
