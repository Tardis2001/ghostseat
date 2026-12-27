// Movimento dos quadros. Só mexe em posição, escala e transparência, que a placa de vídeo desenha
// sem recalcular a página.

const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

/** Sem animação: pedido no sistema, ou computador apertado. */
export const calm = () => document.documentElement.dataset.efeitos === 'menos' || matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Põe o quadro num lugar novo. Ele desliza de onde está agora, mesmo no meio de outro movimento. */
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

/** Some com movimento e só então sai da página. */
export function leave(el) {
  el.inert = true;
  if (calm()) return el.remove();
  el.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(0.9)' }], { duration: 180, easing: 'ease-in', fill: 'forwards' }).finished.then(() => el.remove(), () => el.remove());
}

const GAP = 12;

/** A maior caixa 16:9 que cabe na área, centralizada. */
export function fit(area) {
  const w = Math.min(area.w, (area.h * 16) / 9);
  const h = (w * 9) / 16;
  return { x: area.x + (area.w - w) / 2, y: area.y + (area.h - h) / 2, w, h };
}

/** Todos do mesmo tamanho, o maior possível, com a última fileira centralizada. */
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

/** Uma fileira de miniaturas em cima. Encolhem para caber todas. */
export function strip(area, n, height) {
  const w = Math.min((height * 16) / 9, (area.w - 8 * (n - 1)) / n);
  const h = (w * 9) / 16;
  const left = area.x + (area.w - n * w - (n - 1) * 8) / 2;
  return Array.from({ length: n }, (_, i) => ({ x: left + i * (w + 8), y: area.y, w, h }));
}
