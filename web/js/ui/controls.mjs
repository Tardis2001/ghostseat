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

export const number = (n) => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 });

/**
 * A limit on a slider. `off` is the name of the end where there is no limit: the right one, or the left one
 * with `offFirst`. Without `ends`, every position is a value, and `text` names it.
 */
export function slider(name, { min, max, step, unit, off, offFirst = false, ends = true, text = (v) => (v > 0 ? `${number(v)}${unit}` : off), note = '', onInput, onChange = () => {} }) {
  const input = h('input', { type: 'range', min: ends && offFirst ? min - step : min, max: ends && !offFirst ? max + step : max, step, 'aria-label': name });
  const value = h('output');
  const isOff = (v) => ends && (offFirst ? v < min : v > max);
  const read = () => (isOff(Number(input.value)) ? 0 : Number(input.value));
  const paint = () => {
    value.textContent = text(read());
    input.setAttribute('aria-valuetext', value.textContent);
    input.style.setProperty('--fill', `${((input.value - input.min) / (input.max - input.min)) * 100}%`);
  };
  // While dragging, only the number follows. The limit changes when the person lets go.
  input.addEventListener('input', () => (paint(), onInput?.(read())));
  input.addEventListener('change', () => onChange(read()));
  return {
    ...row(name, note, [input, value]),
    set(v) {
      if (document.activeElement === input && input.matches(':active') && !input.disabled) return;
      input.value = !ends || v > 0 ? v : offFirst ? min - step : max + step;
      paint();
    },
    /** Locked, it only shows. `shown` takes the place of the value, such as a range. */
    lock(on, shown = '') {
      input.disabled = on;
      if (shown) input.setAttribute('aria-valuetext', (value.textContent = shown));
    },
  };
}
