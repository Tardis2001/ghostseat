// Copying the log, the same way anywhere on the screen.
import { logText } from '../log.mjs';
import { dialog, h, toast } from './dom.mjs';
import { icon } from './icons.mjs';

/** The room puts its summary here (kind of network, streams). */
let summary = async () => [];
export const setSummary = (fn) => (summary = fn ?? (async () => []));

export async function copyText(text, done) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    dialog(h('h2', {}, 'Copie o texto abaixo'), h('textarea', { readOnly: true, rows: 10, value: text, style: { width: '100%' } }));
  }
}

export async function copyLog() {
  const extra = await Promise.race([summary().catch(() => []), new Promise((r) => setTimeout(r, 6000, ['Resumo da rede: demorou demais.']))]);
  await copyText(logText(extra), 'Log copiado');
}

export function copyLogButton(kind = '') {
  const b = h(`button.botao${kind}`, { type: 'button', onclick: async () => {
    b.disabled = true;
    await copyLog();
    b.disabled = false;
  } }, icon('clipboard-list', 16), 'Copiar log');
  return b;
}
