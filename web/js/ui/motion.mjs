// Motion of the tiles. It only touches position, scale and transparency, which the graphics card draws without
// computing the page again.

const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

/** No animation: asked in the system, or a computer short of resources. */
export const calm = () => document.documentElement.dataset.efeitos === 'menos' || matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Puts the tile in a new place. It slides from where it is now, even in the middle of another movement. */
export function moveTo(el, to, { animate = true } = {}) {
  const known = el.style.width !== '';
  const from = known && animate && !calm() ? el.getBoundingClientRect() : null;
  Object.assign(el.style, { left: `${to.x}px`, top: `${to.y}px`, width: `${to.w}px`, height: `${to.h}px` });
  if (!from) return;
  for (const a of el.getAnimations()) if (a.id === 'mover') a.cancel();
  const now = el.getBoundingClientRect();
  const dx = from.left - now.left;
  const dy = from.top - now.top;
  const sx = from.width / now.width;
  const sy = from.height / now.height;
  if (Math.abs(dx) + Math.abs(dy) < 1 && Math.abs(sx - 1) < 0.01) return;
  el.animate(
    [
      { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, transformOrigin: '0 0' },
      { transform: 'none', transformOrigin: '0 0' },
    ],
    { duration: 280, easing: EASE, id: 'mover' },
  );
}

export function enter(el) {
  if (!calm()) el.animate([{ opacity: 0, transform: 'scale(0.9)' }, { opacity: 1, transform: 'none' }], { duration: 240, easing: EASE });
}

/** Leaves smoothly and only then goes out of the page. */
export function leave(el) {
  el.inert = true;
  if (calm()) return el.remove();
  el.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(0.9)' }], { duration: 180, easing: 'ease-in', fill: 'forwards' }).finished.then(() => el.remove(), () => el.remove());
}

const GAP = 12;

/** The largest 16:9 box that fits in the area, centred. */
export function fit(area) {
  const w = Math.min(area.w, (area.h * 16) / 9);
  const h = (w * 9) / 16;
  return { x: area.x + (area.w - w) / 2, y: area.y + (area.h - h) / 2, w, h };
}

/** All the same size, as large as possible, with the last row centred. */
export function grid(area, n) {
  let best = { w: 0, cols: 1 };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const w = Math.min((area.w - GAP * (cols - 1)) / cols, (((area.h - GAP * (rows - 1)) / rows) * 16) / 9);
    if (w > best.w) best = { w, cols, rows };
  }
  const { w, cols, rows } = best;
  const h = (w * 9) / 16;
  const top = area.y + (area.h - rows * h - (rows - 1) * GAP) / 2;
  return Array.from({ length: n }, (_, i) => {
    const row = Math.floor(i / cols);
    const inRow = row === rows - 1 ? n - row * cols : cols;
    const left = area.x + (area.w - inRow * w - (inRow - 1) * GAP) / 2;
    return { x: left + (i % cols) * (w + GAP), y: top + row * (h + GAP), w, h };
  });
}

/** A row of thumbnails on top. They shrink so all of them fit. */
export function strip(area, n, height) {
  const w = Math.min((height * 16) / 9, (area.w - 8 * (n - 1)) / n);
  const h = (w * 9) / 16;
  const left = area.x + (area.w - n * w - (n - 1) * 8) / 2;
  return Array.from({ length: n }, (_, i) => ({ x: left + i * (w + 8), y: area.y, w, h }));
}
