import { BRAND, DOWNLOADS, INSTALL_LINUX } from '../brand.mjs';
import { hide, log } from '../log.mjs';
import { look } from '../session.mjs';
import { copyText } from './copylog.mjs';
import { dialog, h, store } from './dom.mjs';
import { icon } from './icons.mjs';
import { openSettings } from './settings.mjs';
import { errorText } from './text.mjs';
import { updateNotice } from './updates.mjs';

const field = (label, props) => {
  const input = h('input', props);
  return { el: h('label.campo', {}, h('span', {}, label), input), input };
};

const brand = () => h('div.marca', {}, h('img', { src: '/imagens/icone-192.png', alt: '', width: 96, height: 96 }), h('h1', {}, BRAND.name));

/** One send at a time: the button shows it is working and comes back if there is an error. */
function busy(button, error, label, run) {
  return async (e) => {
    e?.preventDefault();
    if (button.disabled) return;
    const old = button.textContent;
    button.disabled = true;
    button.textContent = label;
    error.textContent = '';
    try {
      await run();
    } catch (err) {
      error.textContent = errorText(err);
      log('entrar', `${err.code ?? err.name}: ${err.status ?? err.message}`);
    }
    button.disabled = false;
    button.textContent = old;
  };
}

export function homeView(api, { message = '' } = {}) {
  const name = field('Seu nome', { value: store.get('nome') ?? '', maxLength: 24, autocomplete: 'nickname', placeholder: 'Como você aparece na sala' });
  const error = h('p.erro', { role: 'alert' }, message);
  const named = (fn) => () => {
    const v = name.input.value.trim();
    if (v) return fn(v);
    name.input.focus();
    throw { code: 'falta_nome' };
  };

  const link = field('Código ou link da sala', { placeholder: 'Ex.: K7M 2QX', autocomplete: 'off', spellcheck: false });
  link.el.hidden = api.isApp;
  link.el.classList.toggle('abre', api.isApp);
  const enter = h('button.botao.grande', { type: 'button' }, 'Entrar em uma sala');
  enter.classList.toggle('principal', !api.isApp);
  enter.onclick = busy(enter, error, 'Entrando…', named((v) => {
    if (link.el.hidden) {
      link.el.hidden = false;
      link.input.focus();
      return;
    }
    const target = api.parseLink(link.input.value);
    if (!target) throw { code: 'link_invalido' };
    return api.join(target, v).catch((e) => {
      if (e.code !== 'precisa_senha') throw e;
      store.set('nome', v);
      api.openRoom(target);
    });
  }));
  // With braces on purpose: returning `false` here would cancel the key and lock the field.
  link.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') enter.click();
  });

  const password = field('Senha da sala (opcional)', { maxLength: 64, autocomplete: 'off' });
  password.el.classList.add('abre');
  password.el.hidden = true;
  const create = h('button.botao.principal.grande', { type: 'button' }, 'Criar sala');
  create.onclick = busy(create, error, 'Criando…', named((v) => api.create(v, password.input.value)));
  const withPassword = h('button.botao.simples', { type: 'button', onclick: () => {
    password.el.hidden = false;
    withPassword.hidden = true;
    password.input.focus();
  } }, 'Adicionar senha');

  const notice = updateNotice();
  const el = h('main.inicio', {},
    notice.el,
    api.isApp && h('button.redondo.canto', { type: 'button', 'aria-label': 'Configurações', title: 'Configurações', onclick: () => {
      if (document.querySelector('dialog[open]')) return;
      const bridge = globalThis.ghostseat;
      bridge.watchUsage(true);
      openSettings({ onUsage: (fn) => bridge.onUsage(({ app }) => fn(app)) }).addEventListener('close', () => bridge.watchUsage(false));
    } }, icon('settings', 20)),
    h('div.cartao', {},
      brand(),
      h('p.sub', {}, api.isApp ? 'Transmita sua tela para seus amigos.' : 'Assista às transmissões dos seus amigos pelo navegador.'),
      name.el,
      api.isApp && [password.el, create, withPassword],
      link.el,
      enter,
      error,
      !api.isApp && h('p.sub', {}, 'Para criar salas e transmitir, ', installButton('linkado', 'baixe o aplicativo'), '.'),
    ));
  queueMicrotask(() => (name.input.value ? null : name.input.focus()));
  return { el, destroy: notice.close };
}

/** For whoever opened the link: only the name is missing and, if there is one, the password. */
export function joinView(api, target) {
  const name = field('Seu nome', { value: store.get('nome') ?? '', maxLength: 24, autocomplete: 'nickname', required: true });
  const password = field('Senha da sala', { type: 'password', maxLength: 64, autocomplete: 'off' });
  password.el.classList.add('abre');
  password.el.hidden = true;
  const error = h('p.erro', { role: 'alert' });
  const enter = h('button.botao.principal.grande', { type: 'submit' }, 'Entrar');
  const form = h('form.cartao', {},
    brand(),
    h('p.sub', {}, 'Você recebeu um convite para esta sala.'),
    name.el, password.el, enter, error);
  form.onsubmit = busy(enter, error, 'Entrando…', async () => {
    const v = name.input.value.trim();
    if (!v) throw { code: 'falta_nome' };
    try {
      await api.join(target, v, password.input.value);
    } catch (e) {
      if (e.code === 'precisa_senha' && password.el.hidden) {
        password.el.hidden = false;
        password.input.focus();
        return;
      }
      throw e;
    }
  });
  // The card only shows when it is already known whether there is a password: no field arrives later. With a slow server
  // it shows anyway, and the password is asked when joining.
  const waiting = h('div.giro', { role: 'status', 'aria-label': 'Carregando' });
  const el = h('main.inicio', {}, waiting);
  const ready = () => {
    if (!waiting.isConnected) return;
    waiting.replaceWith(form);
    (name.input.value ? enter : name.input).focus();
  };
  look(target.base, target.room).then((r) => {
    if (!r.exists) error.textContent = errorText('sala_nao_existe');
    if (waiting.isConnected) password.el.hidden = !r.password;
  }, () => {}).then(ready);
  setTimeout(ready, 2500);
  return { el };
}

/** Which installer fits this computer: 'windows', 'linux', or null on a phone. */
export function installer() {
  const ua = navigator.userAgent;
  if (/android|iphone|ipad|mobile/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return null;
  if (/windows/i.test(ua)) return 'windows';
  if (/linux|x11/i.test(ua)) return 'linux';
  return null;
}

/** On Linux the app is installed with one command. */
export function installOnLinux() {
  dialog(
    h('h2', {}, 'Instalar no Linux'),
    h('p.sub', {}, 'Execute este comando no terminal:'),
    h('code.comando', {}, INSTALL_LINUX),
    h('button.botao.principal.grande', { type: 'button', onclick: () => copyText(INSTALL_LINUX, 'Comando copiado') }, icon('link', 18), 'Copiar comando'),
    h('p.sub', {}, 'Sem suporte a Flatpak? ', h('a', { href: DOWNLOADS.linux }, 'Baixe o AppImage'), '.'),
  );
}

/** A link or a button that installs the app here. */
export function installButton(kind, ...content) {
  return installer() === 'linux'
    ? h(`button.${kind}`, { type: 'button', onclick: installOnLinux }, content)
    : h(`a.${kind}`, { href: DOWNLOADS.windows }, content);
}
