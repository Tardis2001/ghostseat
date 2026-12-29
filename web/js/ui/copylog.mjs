// Copying the log, the same way anywhere on the screen.
import { logText } from '../log.mjs';
import { dialog, h, toast } from './dom.mjs';
import { icon } from './icons.mjs';
import { tr } from '../i18n.mjs';

/** The room puts its summary here (kind of network, streams). */
let summary = async () => [];
export const setSummary = (fn) => (summary = fn ?? (async () => []));

/** In the app, the program itself writes: a page only may while its window is in front. */
const write = (text) => (globalThis.ghostseat?.copy ? globalThis.ghostseat.copy(text) : navigator.clipboard.writeText(text));

export async function copyText(text, done) {
  try {
    await write(text);
    toast(done);
  } catch {
    dialog(h('h2', {}, tr`Copie o texto abaixo`), h('textarea', { readOnly: true, rows: 10, value: text, style: { width: '100%' } }));
  }
}

const within = (ms) => Promise.race([summary().catch(() => []), new Promise((r) => setTimeout(r, ms, ['Network summary: it took too long.']))]);

/**
 * In the app, the log is copied at the click. The network test takes some seconds: its summary goes in later, and only if
 * the person has not copied anything else meanwhile.
 */
export async function copyLog() {
  const swap = globalThis.ghostseat?.swapCopy;
  if (!swap) return copyText(logText(await within(1500)), tr`Log copiado`);
  const first = logText(['Network summary: still being measured.']);
  await copyText(first, tr`Log copiado`);
  await swap(first, logText(await within(6000)));
}

export function copyLogButton(kind = '') {
  const b = h(`button.btn${kind}`, { type: 'button', onclick: async () => {
    b.disabled = true;
    await copyLog();
    b.disabled = false;
  } }, icon('clipboard-list', 16), tr`Copiar log`);
  return b;
}
