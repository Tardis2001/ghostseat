// Um menu que abre por cima de um botão: ao passar o mouse, ou pela setinha, com clique ou teclado.
import { h } from './dom.mjs';
import { icon } from './icons.mjs';

const OPEN_MS = 120;
/** Uma folga para o mouse atravessar do botão até o menu. */
const CLOSE_MS = 280;

/**
 * `around` é a área que abre o menu ao passar o mouse, e `arrow` o botão que o abre no clique. `items` são
 * { icon, label, onclick }. `enabled` diz se há o que mostrar agora.
 */
export function hoverMenu(around, arrow, items, enabled = () => true) {
  let timer = 0;
  let hovered = false;
  const buttons = items.map((i) => h('button.item', { type: 'button', role: 'menuitem', onclick: () => (show(false), i.onclick()) }, icon(i.icon, 18), i.label));
  const el = h('div.menu', { role: 'menu', hidden: true }, buttons);
  arrow.setAttribute('aria-haspopup', 'menu');
  arrow.setAttribute('aria-expanded', 'false');
  function show(on) {
    clearTimeout(timer);
    on = on && enabled();
    el.hidden = !on;
    around.classList.toggle('aberto', on);
    arrow.setAttribute('aria-expanded', String(on));
  }
  const later = (on, ms) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      hovered = on && el.hidden;
      show(on);
    }, ms);
  };
  // No toque não existe "passar por cima": ali quem abre é a setinha.
  around.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && later(true, OPEN_MS));
  around.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && later(false, CLOSE_MS));
  around.addEventListener('focusout', (e) => !around.contains(e.relatedTarget) && later(false, 0));
  around.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !el.hidden) {
      e.stopPropagation();
      show(false);
      arrow.focus();
    }
  });
  arrow.addEventListener('click', () => {
    // Aberto só por passar o mouse, o clique na setinha não fecha: a pessoa quis abrir.
    const on = el.hidden || hovered;
    hovered = false;
    show(on);
    if (on) buttons[0].focus();
  });
  around.append(el);
  return { close: () => show(false) };
}
