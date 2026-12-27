import { BRAND, DOWNLOADS } from '../brand.mjs';
import { hide, log } from '../log.mjs';
import { look } from '../session.mjs';
import { h, store } from './dom.mjs';
import { icon } from './icons.mjs';
import { openSettings } from './settings.mjs';
import { errorText } from './text.mjs';

const field = (label, props) => {
  const input = h('input', props);
  return { el: h('label.campo', {}, h('span', {}, label), input), input };
};

const brand = () => h('div.marca', {}, h('img', { src: '/imagens/logo.svg', alt: '', width: 72, height: 72 }), h('h1', {}, BRAND.name));

/** Um envio por vez: o botão mostra que está trabalhando e volta se der erro. */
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
  // Com chaves de propósito: devolver `false` aqui cancelaria a tecla e travaria o campo.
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

  const el = h('main.inicio', {},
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
      !api.isApp && h('p.sub', {}, 'Para criar salas e transmitir, ', h('a', { href: downloadLink() ?? DOWNLOADS.windows }, 'baixe o aplicativo'), '.'),
    ));
  queueMicrotask(() => (name.input.value ? null : name.input.focus()));
  return { el };
}

/** Quem abriu o link: falta só o nome e, se houver, a senha. */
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
  // O cartão só aparece quando já se sabe se há senha: nenhum campo chega depois. Com o servidor lento, ele
  // aparece assim mesmo, e a senha é pedida ao entrar.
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

/** O instalador certo para este computador, ou null no celular. */
export function downloadLink() {
  const ua = navigator.userAgent;
  if (/android|iphone|ipad|mobile/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return null;
  if (/windows/i.test(ua)) return DOWNLOADS.windows;
  if (/linux|x11/i.test(ua)) return DOWNLOADS.linux;
  return null;
}
