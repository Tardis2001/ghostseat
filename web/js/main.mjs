import { BRAND } from './brand.mjs';
import { hide, log } from './log.mjs';
import { Session } from './session.mjs';
import { errorText } from './ui/text.mjs';
import { confirm, store, toast } from './ui/dom.mjs';
import { homeView, joinView } from './ui/home.mjs';
import { roomView } from './ui/room.mjs';

const bridge = globalThis.ghostseat;
const root = document.getElementById('app');
const here = bridge ? bridge.server : location.origin;
let view = null;
let session = null;

document.title = BRAND.name;

/** Lê um link de sala, o código dele ou o código curto, digitado de qualquer jeito. */
export function parseLink(text) {
  const s = String(text ?? '').trim();
  const typed = s.replace(/[\s.-]/g, '');
  const short = /^[a-z0-9]{6}$/i.test(typed) ? typed : /\/s\/([a-z0-9]{6})$/i.exec(s)?.[1];
  if (short) return { room: short.toLowerCase(), base: bridge && /^https:/i.test(s) ? new URL(s).origin : here };
  const code = /(?:^|\/s\/)([a-z2-9]{4}-?[a-z2-9]{4}-?[a-z2-9]{4})(?:$|[/?#])/i.exec(s)?.[1];
  if (!code) return null;
  const room = code.toLowerCase().replace(/-/g, '').replace(/(.{4})(?=.)/g, '$1-');
  let base = here;
  if (/^https?:\/\//i.test(s)) {
    const url = new URL(s);
    if (url.protocol === 'https:' || url.hostname === 'localhost') base = url.origin;
    else return null;
  }
  // A página só pode falar com o próprio endereço.
  return { room, base: bridge ? base : here };
}

function show(next) {
  view?.destroy?.();
  view = next;
  root.replaceChildren(next.el);
}

const client = bridge ? 'app' : 'web';
const api = {
  isApp: !!bridge,
  /** O aplicativo pergunta antes de fechar no meio de uma transmissão. */
  setLive: (on) => bridge?.setLive(on),
  parseLink,
  async create(name, password) {
    hide(name, password);
    store.set('nome', name);
    enter(await Session.create(here, { name, password, client }), here);
  },
  async join(target, name, password) {
    hide(name, password);
    store.set('nome', name);
    enter(await Session.join(target.base, { room: target.room, name, password, client }), target.base);
  },
  home: (message) => {
    bridge?.setRoom(false);
    if (!bridge) history.replaceState(null, '', '/');
    show(homeView(api, { message }));
  },
  openRoom: (target) => {
    bridge?.setRoom(false);
    if (!bridge) history.replaceState(null, '', `/s/${target.room}`);
    show(joinView(api, target));
  },
};

function enter(s) {
  session = s;
  bridge?.setRoom(true);
  log('sala', `entrou, ${s.members.length} na sala`);
  if (!bridge) history.replaceState(null, '', `/s/${s.room}`);
  s.addEventListener('ended', ({ detail }) => {
    session = null;
    api.home(errorText(detail));
  });
  show(roomView(api, s, () => {
    session = null;
    s.leave();
    api.home();
  }));
  s.start();
}

addEventListener('pagehide', () => session?.leave());
// O celular guarda a página fechada e a mostra de novo ao voltar: a sala dela já acabou.
addEventListener('pageshow', (e) => e.persisted && location.reload());

if (bridge) {
  bridge.onLog((line) => log('motor', line));
  bridge.onClosing(async () => {
    if (await confirm({ title: `Fechar o ${BRAND.name}?`, text: 'Sua transmissão será encerrada.', yes: 'Fechar' })) bridge.close();
  });
  bridge.onLink((link) => {
    const target = parseLink(link.room);
    if (!target) return toast(errorText('link_invalido'));
    const name = link.name || store.get('nome');
    session?.leave();
    session = null;
    // Um site qualquer pode chamar este atalho: num ponto de encontro que não é o nosso, a
    // pessoa confirma antes de entrar.
    if (!name || target.base !== here) return api.openRoom(target);
    api.join(target, name).catch(() => api.openRoom(target));
  });
  api.home();
} else {
  const target = parseLink(location.href);
  if (target) api.openRoom(target);
  else api.home(location.pathname.startsWith('/s/') ? errorText('link_invalido') : '');
}
