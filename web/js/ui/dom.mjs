import { tr } from '../i18n.mjs';
/** Creates an element: h('button.btn.primary', { onclick }, 'Entrar'). */
export function h(spec, props = {}, ...children) {
  const [tag, ...classes] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (classes.length) el.className = classes.join(' ');
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') for (const [n, s] of Object.entries(v)) el.style.setProperty(n, s);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return el;
}

/** A label on top of a text field. */
export function field(label, props) {
  const input = h('input', props);
  return { el: h('label.field', {}, h('span', {}, label), input), input };
}

const filled = new WeakMap();
/**
 * Rebuilds the content only when `key` changes. Swapping a button while the person is clicking makes the browser lose
 * the click, or hand it to whatever is behind.
 */
export function fill(el, key, build) {
  const k = JSON.stringify(key);
  if (filled.get(el) === k) return;
  filled.set(el, k);
  el.replaceChildren(...[build()].flat(Infinity).filter((c) => c != null && c !== false));
}

/** Swaps only the rows that changed. The others stay in place, with whatever click they are getting. */
export function keep(el, rows) {
  const old = new Map([...el.children].map((c) => [c.outerHTML, c]));
  const next = rows.map((r) => old.get(r.outerHTML) ?? r);
  for (const c of [...el.children]) if (!next.includes(c)) c.remove();
  next.forEach((r, i) => el.children[i] !== r && el.insertBefore(r, el.children[i] ?? null));
}

/** A short notice that goes away by itself. */
export function toast(text, action, ms = action ? 12_000 : 3500) {
  document.querySelector('.banner.loose')?.remove();
  const el = h('div.banner.loose', { role: action ? 'alert' : 'status' }, h('span', {}, text), action);
  (document.fullscreenElement ?? document.body).append(el);
  setTimeout(() => el.remove(), ms);
}

/** How long a dialog takes to leave (app.css, .dialog). */
const LEAVING_MS = 160;

/**
 * The caller gets the answer at once (`close`). The dialog still leaves smoothly, without being clickable or readable,
 * and only then goes out of the page.
 */
export function dialog(...children) {
  const leave = () => {
    el.inert = true;
    el.setAttribute('aria-hidden', 'true');
    setTimeout(() => el.remove(), LEAVING_MS + 40);
  };
  const el = h('dialog.dialog', { onclose: leave, onclick: (e) => e.target === el && el.close() }, h('div', {}, children));
  // In full screen, only what is inside it shows.
  (document.fullscreenElement ?? document.body).append(el);
  el.showModal();
  return el;
}

/** Asks before doing something that cannot be undone. Resolves to true only on the confirm button. */
export function confirm({ title, text, yes, danger = true }) {
  // Repeated clicks do not open one question on top of another.
  if (document.querySelector('dialog[open]')) return Promise.resolve(false);
  return new Promise((resolve) => {
    let answer = false;
    const box = dialog(
      h('h2', {}, title),
      text && h('p.sub', {}, text),
      h('div.actions', {},
        h('button.btn', { type: 'button', onclick: () => box.close() }, tr`Cancelar`),
        h(`button.btn.${danger ? 'danger' : 'primary'}`, { type: 'button', autofocus: true, onclick: () => ((answer = true), box.close()) }, yes)),
    );
    box.addEventListener('close', () => resolve(answer));
  });
}

const KEY = 'ghostseat.';

/** Names and values saved up to 0.5, in Portuguese. They move to the new ones once. */
function modernise(s) {
  const names = { nome: 'name', desempenho: 'performance', personalizado: 'custom', transmitir: 'share', previa: 'preview', participantes: 'participants', sons: 'sounds', avancado: 'advanced', 'janelinha-sala': 'floating', teste: 'benchmark' }; // english-ok
  const values = { '"leve"': '"light"', '"qualidade"': '"quality"', '"personalizado"': '"custom"' }; // english-ok
  for (const [old, now] of Object.entries(names)) {
    const v = s.getItem(KEY + old);
    if (v === null) continue;
    if (s.getItem(KEY + now) === null) s.setItem(KEY + now, old === 'nome' ? v : v.replace(/"(?:leve|qualidade|personalizado)"/g, (w) => values[w]));
    s.removeItem(KEY + old);
  }
}
try {
  modernise(localStorage);
} catch {
  // Storage blocked, or outside a page.
}

/** Preferences of this device. Works even with the storage blocked. */
export const store = {
  get(k, session = false) {
    try {
      return JSON.parse((session ? sessionStorage : localStorage).getItem(KEY + k));
    } catch {
      return null;
    }
  },
  set(k, v, session = false) {
    try {
      const s = session ? sessionStorage : localStorage;
      if (v == null) s.removeItem(KEY + k);
      else s.setItem(KEY + k, JSON.stringify(v));
    } catch {
      // A private window or a full storage: it just does not remember.
    }
  },
};
