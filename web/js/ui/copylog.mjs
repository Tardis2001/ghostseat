// Copiar o log, do mesmo jeito em qualquer lugar da tela.
import { logText } from '../log.mjs';
import { dialog, h, toast } from './dom.mjs';
import { icon } from './icons.mjs';

/** A sala põe aqui o resumo dela (tipo de rede, transmissões). */
let summary = async () => [];
export const setSummary = (fn) => (summary = fn ?? (async () => []));

export async function copyText(text, done) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    dialog(h('h2', {}, 'Copie daqui'), h('textarea', { readOnly: true, rows: 10, value: text, style: { width: '100%' } }));
  }
}

export async function copyLog() {
  const extra = await Promise.race([summary().catch(() => []), new Promise((r) => setTimeout(r, 6000, ['Resumo da rede: demorou demais.']))]);
  await copyText(logText(extra), 'Log copiado. Cole na conversa com quem vai ajudar.');
}

export function copyLogButton(kind = '') {
  const b = h(`button.botao${kind}`, { type: 'button', onclick: async () => {
    b.disabled = true;
    await copyLog();
    b.disabled = false;
  } }, icon('clipboard-list', 16), 'Copiar log');
  return b;
}
