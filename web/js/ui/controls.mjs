// Pieces shared by the settings and by the owner's panel.
import { h } from './dom.mjs';

/** A row: name and description on the left, control on the right. In a narrow window, the control goes below. */
export function row(name, note, control) {
  const text = h('span.sub', {}, note);
  text.hidden = !note;
  // A button inside a <label> would lose its own name to it.
  return { el: h(control instanceof HTMLButtonElement || control instanceof HTMLDivElement ? 'div.row' : 'label.row', {}, h('span.what', {}, name, text), h('span.row-control', {}, control)), note: (t) => ((text.hidden = !t), text.textContent !== t && (text.textContent = t)) };
}

export const toggle = (props) => h('input.toggle', { type: 'checkbox', ...props });

