// Which signaling server this app creates rooms on. Room links always go to the server where the room is.
import { findServer } from '../session.mjs';
import { row } from './controls.mjs';
import { dialog, field, h, store } from './dom.mjs';
import { errorText } from './text.mjs';

const bridge = globalThis.ghostseat;

/** The one the person chose, or the one that came with the app. */
export const currentServer = () => store.get('server') ?? bridge.server;

export function serverRow() {
  const button = h('button.btn', { type: 'button', onclick: () => (button.closest('dialog')?.close(), askServer()) }, 'Alterar');
  return row('Servidor', new URL(currentServer()).host, button).el;
}

/** The same on the first screen, for whoever does not think of looking in the settings. Null on the page of the browser. */
export function serverLine() {
  if (!bridge) return null;
  const { host } = new URL(currentServer());
  return h('p.sub.fine.server', {}, h('span', { title: host }, `Servidor: ${host}`),
    h('button.link', { type: 'button', 'aria-label': 'Alterar servidor', onclick: () => document.querySelector('dialog[open]') || askServer() }, 'Alterar'));
}

/** `suggested` comes from a link on the page of a server: the person still has to confirm. */
export function askServer(suggested) {
  const address = field('Endereço', { value: suggested ?? currentServer(), autocomplete: 'off', spellcheck: false });
  const error = h('p.error', { role: 'alert' });
  const go = h('button.btn.primary', { type: 'submit' }, 'Usar servidor');
  const use = (server) => {
    store.set('server', server === bridge.server ? null : server);
    location.reload();
  };
  const form = h('form.fields', { noValidate: true },
    h('h2', {}, suggested ? 'Usar este servidor?' : 'Alterar servidor'),
    address.el,
    h('p.sub', {}, 'Suas próximas salas serão criadas nele. Quem administra o servidor vê os nomes de quem entra e o endereço IP de cada pessoa. O vídeo não passa por lá.'),
    error,
    h('div.actions', {},
      currentServer() !== bridge.server && h('button.btn', { type: 'button', onclick: () => use(bridge.server) }, 'Usar o padrão'),
      h('button.btn', { type: 'button', onclick: () => box.close() }, 'Cancelar'), go));
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (go.disabled) return;
    go.disabled = true;
    error.textContent = '';
    try {
      use(await findServer(address.input.value));
    } catch (err) {
      error.textContent = errorText(err);
      go.disabled = false;
    }
  };
  const box = dialog(form);
}
