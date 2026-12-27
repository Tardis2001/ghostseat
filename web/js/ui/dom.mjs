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

const filled = new WeakMap();
/**
 * Refaz o conteúdo só quando `key` muda. Trocar um botão enquanto a pessoa está clicando faz o
 * navegador perder o clique, ou entregá-lo ao que está atrás.
 */
export function fill(el, key, build) {
  const k = JSON.stringify(key);
  if (filled.get(el) === k) return;
  filled.set(el, k);
  el.replaceChildren(...[build()].flat(Infinity).filter((c) => c != null && c !== false));
}

/** Troca só as linhas que mudaram. As outras continuam no lugar, com o clique que estiverem recebendo. */
export function keep(el, rows) {
  const old = new Map([...el.children].map((c) => [c.outerHTML, c]));
  const next = rows.map((r) => old.get(r.outerHTML) ?? r);
  for (const c of [...el.children]) if (!next.includes(c)) c.remove();
  next.forEach((r, i) => el.children[i] !== r && el.insertBefore(r, el.children[i] ?? null));
}

/** Aviso curto que some sozinho. */
export function toast(text, action) {
  document.querySelector('.faixa.solta')?.remove();
  const el = h('div.faixa.solta', { role: action ? 'alert' : 'status' }, h('span', {}, text), action);
  (document.fullscreenElement ?? document.body).append(el);
  setTimeout(() => el.remove(), action ? 12_000 : 3500);
}

/** Quanto dura a saída de uma janela (app.css, .janela). */
const LEAVING_MS = 160;

/**
 * Quem chamou recebe a resposta na hora (`close`). A janela ainda some com movimento, sem poder ser clicada nem
 * lida, e só então sai da página.
 */
export function dialog(...children) {
  const leave = () => {
    el.inert = true;
    el.setAttribute('aria-hidden', 'true');
    setTimeout(() => el.remove(), LEAVING_MS + 40);
  };
  const el = h('dialog.janela', { onclose: leave, onclick: (e) => e.target === el && el.close() }, h('div', {}, children));
  // Na tela cheia, só aparece o que está dentro dela.
  (document.fullscreenElement ?? document.body).append(el);
  el.showModal();
  return el;
}

/** Pergunta antes de fazer algo que não volta. Resolve com verdadeiro só no botão de confirmar. */
export function confirm({ title, text, yes, danger = true }) {
  // Cliques repetidos não abrem uma pergunta em cima da outra.
  if (document.querySelector('dialog[open]')) return Promise.resolve(false);
  return new Promise((resolve) => {
    let answer = false;
    const box = dialog(
      h('h2', {}, title),
      text && h('p.sub', {}, text),
      h('div.acoes', {},
        h('button.botao', { type: 'button', onclick: () => box.close() }, 'Cancelar'),
        h(`button.botao.${danger ? 'perigo' : 'principal'}`, { type: 'button', autofocus: true, onclick: () => ((answer = true), box.close()) }, yes)),
    );
    box.addEventListener('close', () => resolve(answer));
  });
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
