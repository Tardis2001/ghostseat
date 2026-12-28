import { BRAND } from './brand.mjs';
import { hide, log } from './log.mjs';
import { access, Session } from './session.mjs';
import { errorText } from './ui/text.mjs';
import { confirm, store, toast } from './ui/dom.mjs';
import { homeView, joinView, keywordView, waitingView } from './ui/home.mjs';
import { roomView } from './ui/room.mjs';
import { askServer, currentServer } from './ui/server.mjs';
import { language, tr } from './i18n.mjs';

const bridge = globalThis.ghostseat;
const root = document.getElementById('app');
const here = bridge ? currentServer() : location.origin;
let view = null;
let session = null;

document.title = BRAND.name;

/** Reads a room link, its code or the short code, typed in any way. */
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
  // The page can only talk to its own address.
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
  /** The app asks before closing in the middle of a stream. */
  setLive: (on) => bridge?.setLive(on),
  parseLink,
  async create(name, password) {
    hide(name, password);
    store.set('name', name);
    const s = await Session.create(here, { name, password, client }).catch((e) => {
      if (e.code !== 'keyword_needed') throw e;
      // The access ran out since the last time, or was removed.
      show(keywordView(api, here, () => api.create(store.get('name'), password)));
    });
    if (s) enter(s, here);
  },
  async join(target, name, password) {
    hide(name, password);
    store.set('name', name);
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

/** The first screen. When the server does not answer, it opens anyway: the keyword is asked when it is needed. */
async function open() {
  const waiting = waitingView();
  show(waiting);
  const needed = await Promise.race([access(here).then((r) => r.needed, () => false), new Promise((r) => setTimeout(r, 2500, false))]);
  if (view !== waiting) return; // A link opened a room meanwhile.
  if (needed) show(keywordView(api, here, () => api.home()));
  else api.home();
}

function enter(s) {
  session = s;
  bridge?.setRoom(true);
  log('room', `joined, ${s.members.length} in the room`);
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
// The phone keeps a closed page and shows it again on the way back: its room has already ended.
addEventListener('pageshow', (e) => e.persisted && location.reload());

if (bridge) {
  bridge.setLanguage(language);
  bridge.onLog((line) => log('engine', line));
  bridge.onClosing(async () => {
    if (await confirm({ title: tr`Fechar o ${BRAND.name}?`, text: tr`Sua transmissão será encerrada.`, yes: tr`Fechar` })) bridge.close();
  });
  bridge.onLink((link) => {
    if (link.server !== undefined) {
      // Never in the middle of a room, and never without asking: any page can call this link.
      if (session) toast(tr`Saia da sala para alterar o servidor.`);
      else if (!document.querySelector('dialog[open]')) askServer(link.server);
      return;
    }
    const target = parseLink(link.room);
    if (!target) return toast(errorText('bad_link'));
    const name = link.name || store.get('name');
    session?.leave();
    session = null;
    // Any site can call this link: on a signaling server that is not ours, the person confirms before
    // joining.
    if (!name || target.base !== here) return api.openRoom(target);
    api.join(target, name).catch(() => api.openRoom(target));
  });
  open();
} else {
  const target = parseLink(location.href);
  if (target) api.openRoom(target);
  else if (location.pathname.startsWith('/s/')) api.home(errorText('bad_link'));
  else open();
}
