// The floating window: the whole app shrinks, with the entire room inside, and stays on top of the others, at the top right corner of
// Discord. It is the same window as always, so it stays out of the person's own stream, as it already did.
import { store, toast } from './dom.mjs';
import { tr } from '../i18n.mjs';

const bridge = globalThis.ghostseat;
/** Far enough from the corner not to cover Discord's top buttons. */
const START = { w: 440, h: 300, dx: 14, dy: 58 };
const SAVED = 'floating';

/** `float` asks the engine. `onChange(on)` arranges the room. */
export class Floating {
  #float;
  #onChange;
  #drag;
  #hold;
  #busy = false;
  #back = null;
  #placed = null;
  /** The way back of the last time, while it lasts. */
  #settling = null;

  static available = !!bridge?.mini;

  /** `drag(on)` and `hold(on)` are the ones of the publisher (engine.mjs). */
  constructor(float, onChange, { drag, hold }) {
    this.#float = float;
    this.#drag = drag;
    this.#hold = hold;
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
    await this.#settling;
    // Where it is now, asked before it shrinks: right after, the answer could already be the small one.
    this.#back = (await this.#float({ on: false })).was ?? null;
    this.#onChange(true);
    await bridge.mini({ on: true, w: at.w, h: at.h });
    const r = await this.#float({ on: true, w: at.w, h: at.h, dx: at.dx, dy: at.dy });
    this.#placed = r.done;
    if (r.done) this.#hold(true);
    if (!r.done) {
      await bridge.mini({ on: true, place: true, ...at, anchor: r.anchor });
      // Outside KDE, Wayland does not let a program put itself on top.
      if (bridge.platform === 'linux') toast(tr`Para manter a janela na frente, clique com o botão direito na barra de título e ative a opção de sempre no topo.`);
    }
  }

  async #close() {
    // Keeps where the person left it, relative to Discord, so the next time it opens the same way.
    let last = null;
    if (this.#placed) {
      const { was, anchor } = await this.#float({ on: false });
      if (was && anchor) last = { w: was.w, h: was.h, dx: anchor.x + anchor.w - was.x - was.w, dy: was.y - anchor.y };
    }
    this.#hold(false);
    const moved = await bridge.mini({ on: false });
    store.set(SAVED, last ?? moved ?? store.get(SAVED));
    this.on = false;
    this.#onChange(false);
    // Not waited for: the buttons answer meanwhile.
    if (this.#placed) this.#settling = this.#settle(this.#back);
  }

  /**
   * The window grows back in its own time, and on a busy computer it may still do so after KWin moved it, and end
   * up somewhere else or small. Asks for the old place until the window stays there for five looks in a row, or
   * until the person floats it again.
   */
  async #settle(back) {
    for (let i = 0, good = 0; i < 24 && good < 5 && back && !this.on; i++) {
      const { was, done } = await this.#float({ on: false, back });
      if (!done || !was) return;
      good = ['x', 'y', 'w', 'h'].every((k) => Math.abs(was[k] - back[k]) <= 2) ? good + 1 : 0;
      if (good === 5) return;
      // Small: the app itself has to grow. KWin does not repeat a size it already asked for.
      if (!good) await bridge.mini({ on: false });
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  /** Holding the strip moves the window. On KDE it has no border of its own, and KWin does the moving. */
  strip(el) {
    el.addEventListener('pointerdown', (e) => {
      if (!this.#placed || bridge.platform !== 'linux' || e.button !== 0 || e.target.closest('button')) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      this.#drag(true);
      el.addEventListener('lostpointercapture', () => this.#drag(false), { once: true });
    });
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
