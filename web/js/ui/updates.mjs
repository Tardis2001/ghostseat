// What the person sees of an update: a line in the settings and, on the home screen, a notice when a new
// version is ready. The work is done by the app (app/updates.mjs).
import { h } from './dom.mjs';
import { icon } from './icons.mjs';
import { tr } from '../i18n.mjs';

const updates = globalThis.ghostseat?.updates ?? globalThis.ghostseatUpdates;
/** The version the person chose to leave for later. It is installed when the app closes. */
let later = null;

/** 0.5.0-beta → 0.5.0 beta */
export const spoken = (v) => String(v).replace('-', ' ');
const named = (v) => (v ? tr`Versão ${spoken(v)}` : tr`Nova versão`);

const NOTES = {
  off: () => tr`Atualização automática indisponível nesta instalação.`,
  idle: () => tr`Atualizações automáticas.`,
  checking: () => tr`Verificando atualizações…`,
  latest: () => tr`Você tem a versão mais recente.`,
  waiting: ({ version }) => tr`${named(version)} disponível. Saia da sala para baixar.`,
  downloading: ({ version, percent }) => (version ? tr`Baixando a versão ${spoken(version)}…` : tr`Baixando a nova versão…`) + (percent == null ? '' : ` ${percent}%`),
  ready: ({ version }) => tr`${named(version)} pronta. Será aplicada ao fechar o aplicativo.`,
  failed: () => tr`Não foi possível verificar. Uma nova tentativa será feita em breve.`,
};

/** The line in the settings: `[control, note(state)]`. The button keeps its size, whatever it says. */
export function updateControl(onNote) {
  const button = h('button.btn.fixed', { type: 'button', onclick: () => (updates.get().status === 'ready' ? updates.restart() : updates.check()) });
  const show = (state) => {
    const ready = state.status === 'ready';
    button.textContent = ready ? tr`Reiniciar agora` : tr`Verificar`;
    button.classList.toggle('primary', ready);
    // In a room, restarting would take the person out of it.
    button.disabled = ['off', 'checking', 'downloading'].includes(state.status) || (ready && !!document.querySelector('.room'));
    onNote(NOTES[state.status](state));
  };
  const state = updates.get();
  queueMicrotask(() => show(state));
  return { button, close: updates.listen(show) };
}

/** The notice on the home screen. It floats, so nothing moves when it appears. */
export function updateNotice() {
  if (!updates) return { el: null, close() {} };
  const text = h('span');
  const el = h('div.banner.update', { hidden: true, role: 'status' },
    icon('download', 18), text,
    h('button.btn.primary', { type: 'button', onclick: () => updates.restart() }, tr`Reiniciar agora`),
    h('button.btn', { type: 'button', onclick: () => {
      later = updates.get().version;
      el.hidden = true;
    } }, tr`Depois`));
  const show = ({ status, version }) => {
    el.hidden = status !== 'ready' || later === version;
    text.textContent = tr`${named(version)} pronta para uso`;
  };
  show(updates.get());
  return { el, close: updates.listen(show) };
}
