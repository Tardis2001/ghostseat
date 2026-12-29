import { BRAND, DOWNLOADS, INSTALL_LINUX } from '../brand.mjs';
import { hide, log } from '../log.mjs';
import { enterGroup, look } from '../session.mjs';
import { copyText, troubleNotice } from './copylog.mjs';
import { dialog, field, h, store } from './dom.mjs';
import { icon } from './icons.mjs';
import { serverLine } from './server.mjs';
import { languageButton } from './language.mjs';
import { openSettings } from './settings.mjs';
import { errorText } from './text.mjs';
import { updateNotice } from './updates.mjs';
import { tr } from '../i18n.mjs';

const keywordField = () => field(tr`Palavra-chave`, { maxLength: 80, autocomplete: 'off', autocapitalize: 'none', spellcheck: false });
/** What the server keeps about each person (server/src/groups.mjs, `enter`). */
const kept = () => h('p.sub.fine', {}, tr`O servidor guarda seu nome, seu grupo, o último acesso e um identificador deste dispositivo.`);

const brand = () => h('div.brand', {}, h('img', { src: '/images/icon-192.png', alt: '', width: 96, height: 96 }), h('h1', {}, BRAND.name));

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
      log('join', `${err.code ?? err.name}: ${err.status ?? err.message}`);
    }
    button.disabled = false;
    button.textContent = old;
  };
}

export function homeView(api, { message = '' } = {}) {
  const name = field(tr`Seu nome`, { value: store.get('name') ?? '', maxLength: 24, autocomplete: 'nickname', placeholder: tr`Como você aparece na sala` });
  const error = h('p.error', { role: 'alert' }, message);
  const named = (fn) => () => {
    const v = name.input.value.trim();
    if (v) return fn(v);
    name.input.focus();
    throw { code: 'name_missing' };
  };

  const link = field(tr`Código ou link da sala`, { placeholder: tr`Ex.: K7M 2QX`, autocomplete: 'off', spellcheck: false });
  link.el.hidden = api.isApp;
  link.el.classList.toggle('expand', api.isApp);
  const enter = h('button.btn.large', { type: 'button' }, tr`Entrar em uma sala`);
  enter.classList.toggle('primary', !api.isApp);
  enter.onclick = busy(enter, error, tr`Entrando…`, named((v) => {
    if (link.el.hidden) {
      link.el.hidden = false;
      link.input.focus();
      return;
    }
    const target = api.parseLink(link.input.value);
    if (!target) throw { code: 'bad_link' };
    return api.join(target, v).catch((e) => {
      if (e.code !== 'password_needed' && e.code !== 'keyword_needed') throw e;
      store.set('name', v);
      api.openRoom(target);
    });
  }));
  // With braces on purpose: returning `false` here would cancel the key and lock the field.
  link.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') enter.click();
  });

  const password = field(tr`Senha da sala (opcional)`, { maxLength: 64, autocomplete: 'off' });
  password.el.classList.add('expand');
  password.el.hidden = true;
  const create = h('button.btn.primary.large', { type: 'button' }, tr`Criar sala`);
  create.onclick = busy(create, error, tr`Criando…`, named((v) => api.create(v, password.input.value)));
  const withPassword = h('button.btn.plain', { type: 'button', onclick: () => {
    password.el.hidden = false;
    withPassword.hidden = true;
    password.input.focus();
  } }, tr`Adicionar senha`);

  const notice = updateNotice();
  const el = h('main.home', {},
    notice.el,
    api.isApp && troubleNotice(),
    api.isApp && h('button.round.corner', { type: 'button', 'aria-label': tr`Configurações`, title: tr`Configurações`, onclick: () => {
      if (document.querySelector('dialog[open]')) return;
      const bridge = globalThis.ghostseat;
      bridge.watchUsage(true);
      openSettings({ onUsage: (fn) => bridge.onUsage(({ app }) => fn(app)) }).addEventListener('close', () => bridge.watchUsage(false));
    } }, icon('settings', 20)),
    languageButton('.corner'),
    h('div.card', {},
      brand(),
      h('p.sub', {}, api.isApp ? tr`Transmita sua tela para seus amigos.` : tr`Assista às transmissões dos seus amigos pelo navegador.`),
      name.el,
      api.isApp && [password.el, create, withPassword],
      link.el,
      enter,
      error,
      !api.isApp && h('p.sub', {}, tr`Para criar salas e transmitir, `, installButton('link', tr`baixe o aplicativo`), tr`. Já instalou? `, h('a', { href: `${BRAND.scheme}://server?url=${encodeURIComponent(location.origin)}` }, tr`Usar no aplicativo`), '.'),
      serverLine(),
    ));
  queueMicrotask(() => (name.input.value ? null : name.input.focus()));
  return { el, destroy: notice.close };
}

/** The first screen while the server says whether this device needs a keyword. */
export const waitingView = () => ({ el: h('main.home', {}, h('div.spinner.late', { role: 'status', 'aria-label': tr`Carregando` })) });

/** First time on a server that asks for a keyword. `done` goes on with what the person was doing. */
export function keywordView(api, base, done) {
  const name = field(tr`Seu nome`, { value: store.get('name') ?? '', maxLength: 24, autocomplete: 'nickname', placeholder: tr`Como você aparece na sala` });
  const keyword = keywordField();
  const error = h('p.error', { role: 'alert' });
  const enter = h('button.btn.primary.large', { type: 'submit' }, tr`Entrar no grupo`);
  const form = h('form.card', {},
    brand(),
    h('p.sub', {}, tr`Digite a palavra-chave que você recebeu para usar este servidor.`),
    name.el, keyword.el, enter, error, kept(), serverLine());
  form.onsubmit = busy(enter, error, tr`Entrando…`, async () => {
    await admit(base, name, keyword);
    await done();
  });
  queueMicrotask(() => (name.input.value ? keyword : name).input.focus());
  return { el: h('main.home', {}, languageButton('.corner'), form) };
}

/** Uses the keyword typed. Once accepted it stays locked: the next step can fail without asking for it again. */
async function admit(base, name, keyword) {
  const v = name.input.value.trim();
  if (!v) throw { code: 'name_missing' };
  if (!keyword.input.value.trim()) throw { code: 'keyword_needed' };
  hide(v, keyword.input.value);
  await enterGroup(base, { keyword: keyword.input.value, name: v });
  store.set('name', v);
  keyword.input.disabled = true;
}

/** For whoever opened the link: only the name is missing and, if there are any, the keyword and the password. */
export function joinView(api, target) {
  const name = field(tr`Seu nome`, { value: store.get('name') ?? '', maxLength: 24, autocomplete: 'nickname', required: true });
  const keyword = keywordField();
  const password = field(tr`Senha da sala`, { type: 'password', maxLength: 64, autocomplete: 'off' });
  const note = kept();
  for (const f of [keyword, password]) f.el.classList.add('expand');
  for (const el of [keyword.el, password.el, note]) el.hidden = true;
  const error = h('p.error', { role: 'alert' });
  const enter = h('button.btn.primary.large', { type: 'submit' }, tr`Entrar`);
  const form = h('form.card', {},
    brand(),
    h('p.sub', {}, tr`Você recebeu um convite para esta sala.`),
    name.el, keyword.el, password.el, enter, error, note);
  form.onsubmit = busy(enter, error, tr`Entrando…`, async () => {
    const v = name.input.value.trim();
    if (!v) throw { code: 'name_missing' };
    if (!keyword.el.hidden && !keyword.input.disabled) await admit(target.base, name, keyword);
    try {
      await api.join(target, v, password.input.value);
    } catch (e) {
      if (e.code === 'keyword_needed' && keyword.el.hidden) {
        keyword.el.hidden = note.hidden = false;
        keyword.input.focus();
        return;
      }
      if (e.code === 'password_needed' && password.el.hidden) {
        password.el.hidden = false;
        password.input.focus();
        return;
      }
      throw e;
    }
  });
  // The card only shows when it is already known whether there is a password: no field arrives later. With a slow server
  // it shows anyway, and the password is asked when joining.
  const waiting = h('div.spinner', { role: 'status', 'aria-label': tr`Carregando` });
  const el = h('main.home', {}, languageButton('.corner'), waiting);
  const ready = () => {
    if (!waiting.isConnected) return;
    waiting.replaceWith(form);
    (name.input.value ? enter : name.input).focus();
  };
  look(target.base, target.room).then((r) => {
    if (!r.exists) error.textContent = errorText('room_not_found');
    if (!waiting.isConnected) return;
    password.el.hidden = !r.password;
    keyword.el.hidden = note.hidden = !r.keyword;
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
    h('h2', {}, tr`Instalar no Linux`),
    h('p.sub', {}, tr`Execute este comando no terminal:`),
    h('code.command', {}, INSTALL_LINUX),
    h('button.btn.primary.large', { type: 'button', onclick: () => copyText(INSTALL_LINUX, tr`Comando copiado`) }, icon('link', 18), tr`Copiar comando`),
    h('p.sub', {}, tr`Sem suporte a Flatpak? `, h('a', { href: DOWNLOADS.linux }, tr`Baixe o AppImage`), '.'),
  );
}

/** A link or a button that installs the app here. */
export function installButton(kind, ...content) {
  return installer() === 'linux'
    ? h(`button.${kind}`, { type: 'button', onclick: installOnLinux }, content)
    : h(`a.${kind}`, { href: DOWNLOADS.windows }, content);
}
