/** Cria um elemento: h('button.botao.principal', { onclick }, 'Entrar'). */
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

/** Aviso curto que some sozinho. */
export function toast(text) {
  document.querySelector('.faixa')?.remove();
  const el = h('div.faixa', { role: 'status' }, text);
  document.body.append(el);
  setTimeout(() => el.remove(), 3500);
}

export function dialog(...children) {
  const el = h('dialog.janela', { onclose: () => el.remove() }, h('div', {}, children));
  document.body.append(el);
  el.showModal();
  return el;
}

const KEY = 'ghostseat.';
/** Preferências deste aparelho. Funciona mesmo com o armazenamento bloqueado. */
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
      // Janela anônima ou armazenamento cheio: só não lembra.
    }
  },
};
