// Copying the log, the same way anywhere on the screen.
import { brokenLog, logText, markTrouble, troubleNow } from '../log.mjs';
import { dialog, h, toast } from './dom.mjs';
import { icon } from './icons.mjs';
import { tr } from '../i18n.mjs';

/** The room puts its summary here (kind of network, streams). */
let summary = async () => [];
export const setSummary = (fn) => (summary = fn ?? (async () => []));

/** In the app, the program itself writes: a page only may while its window is in front. */
const write = (text) => {
  const app = globalThis.ghostseat?.copy ?? globalThis.ghostseatHost?.copy;
  return app ? app(text) : navigator.clipboard.writeText(text);
};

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

/** Every session kept on this computer, in a file. Only in the app. */
export function exportLogButton() {
  const b = h('button.btn', { type: 'button', onclick: async () => {
    b.disabled = true;
    try {
      if (await globalThis.ghostseat.log.export()) toast(tr`Log exportado`);
    } catch {
      toast(tr`Não foi possível salvar o arquivo.`);
    }
    b.disabled = false;
  } }, icon('download', 16), tr`Exportar log`);
  return b;
}

let before = null;
/**
 * On the home screen: the app did not close as it should the last time, or something went wrong in the room just now. It
 * stays until the person closes it, and its button copies the session that failed.
 */
export function troubleNotice() {
  before ??= brokenLog();
  const now = troubleNow();
  if (!before && !now) return null;
  const text = { stream: tr`Houve um problema na última transmissão.`, room: tr`Você saiu da sala por causa de um problema.` };
  const el = h('div.banner.trouble', { role: 'status' },
    h('span', {}, text[now] ?? tr`O Ghostseat não foi fechado corretamente da última vez.`),
    now ? copyLogButton() : h('button.btn', { type: 'button', onclick: () => copyText(before, tr`Log copiado`) }, icon('clipboard-list', 16), tr`Copiar log`),
    h('button.round', { type: 'button', 'aria-label': tr`Fechar`, onclick: () => {
      if (now) markTrouble('');
      else before = '';
      el.remove();
    } }, icon('x', 16)));
  return el;
}
