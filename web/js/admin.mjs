// The page of the owner of the signaling server: who may use it, and what is going on now. Nothing shows before the
// login, and the server checks the session on every request (server/src/admin.mjs).
import { BRAND, SERVER_APP } from './brand.mjs';
import { call } from './session.mjs';
import { row, toggle } from './ui/controls.mjs';
import { copyText } from './ui/copylog.mjs';
import { confirm, dialog, field, h, toast } from './ui/dom.mjs';
import { icon } from './ui/icons.mjs';
import { enter, leave } from './ui/motion.mjs';
import { errorText } from './ui/text.mjs';

/** Inside the server app, there is also the part about the server itself, and no login. */
const host = globalThis.ghostseatHost ? await import('./host.mjs') : null;

const EVERY_MS = 3000;
const MIN_PASSWORD = 10;

const ERRORS = {
  name_missing: 'Digite o nome do grupo.',
  keyword_short: 'A palavra-chave precisa ter pelo menos 4 caracteres.',
  keyword_taken: 'Outro grupo já usa esta palavra-chave.',
  bad_limit: 'O limite precisa estar entre 1 e 500 pessoas.',
  too_many_groups: 'O servidor atingiu o limite de grupos.',
  group_not_found: 'Este grupo não existe mais.',
  member_not_found: 'Esta pessoa já foi removida.',
  password_short: `A senha precisa ter pelo menos ${MIN_PASSWORD} caracteres.`,
  password_differs: 'As senhas digitadas são diferentes.',
  wrong_key: 'Este link de configuração não é válido.',
  sign_in: 'Sua sessão expirou. Entre novamente.',
};
const problem = (e) => ERRORS[e?.code] ?? errorText(e);
const post = (path, body = {}) => call('', `admin/${path}`, body, { timeout: 10_000 });

const title = host ? SERVER_APP.name : `Painel do ${BRAND.name}`;
const root = document.getElementById('app');
let screen = { mode: '', update() {} };
/** The setup key comes after the # of the address, which the browser never sends by itself. */
let key = decodeURIComponent(location.hash.slice(1));

const put = (el, text) => el.textContent !== text && (el.textContent = text);
const people = (n) => (n === 1 ? '1 pessoa' : `${n} pessoas`);

function ago(ms) {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return 'agora há pouco';
  if (min < 60) return `há ${min} min`;
  if (min < 24 * 60) return `há ${Math.floor(min / 60)} h`;
  const days = Math.floor(min / 60 / 24);
  return days === 1 ? 'há 1 dia' : `há ${days} dias`;
}

/** Easy to dictate and hard to guess: two words and a number. */
function suggestion() {
  const words = 'amora anel arara areia aveia balsa bambu barco bolha brasa brisa cabide cacau cacto canela canoa caqui casulo cebola cesta chuva cobre colina concha coral cravo dado dunas ervilha escada esmalte faisca farol feijao figo floresta folha gaita garoa girassol goiaba granito grilo hortela ilha jangada janela jardim junco laranja lenha limoeiro linho lontra lousa manga mapa marmelo martelo melado moinho musgo neblina nuvem oliva orvalho panela papel pedra pepino pinho pipa pitanga ponte quiabo rampa remo riacho roda salgueiro sereno sino tambor telha tijolo trigo tucano vagalume varanda vento violeta xadrez zinco'.split(' '); // english-ok
  const [a, b, n] = crypto.getRandomValues(new Uint32Array(3));
  return `${words[a % words.length]} ${words[b % words.length]} ${10 + (n % 90)}`;
}

// --- before the login ---

/** A form that shows it is working and says what went wrong. */
function form({ title, text, fields, button, run }) {
  const error = h('p.error', { role: 'alert' });
  const go = h('button.btn.primary.large', { type: 'submit' }, button);
  const el = h('form.card', {},
    h('div.brand', {}, h('img', { src: '/images/icon-192.png', alt: '', width: 72, height: 72 }), h('h1', {}, title)),
    text && h('p.sub', {}, text), fields.map((f) => f.el), go && button && [go, error]);
  el.onsubmit = async (e) => {
    e.preventDefault();
    if (go.disabled) return;
    go.disabled = true;
    error.textContent = '';
    try {
      await run();
      await refresh();
    } catch (err) {
      error.textContent = problem(err);
    }
    go.disabled = false;
  };
  queueMicrotask(() => fields[0]?.input.focus());
  return h('main.home', {}, el);
}

const passwordField = (label, props) => field(label, { type: 'password', maxLength: 200, ...props });

function newPasswords() {
  const first = passwordField('Nova senha', { autocomplete: 'new-password' });
  const second = passwordField('Confirmar senha', { autocomplete: 'new-password' });
  return { fields: [first, second], read() {
    if (first.input.value.length < MIN_PASSWORD) throw { code: 'password_short' };
    if (first.input.value !== second.input.value) throw { code: 'password_differs' };
    return first.input.value;
  } };
}

const screens = {
  login() {
    const password = passwordField('Senha', { autocomplete: 'current-password' });
    return { el: form({ title: 'Painel', text: 'Acesso restrito ao administrador do servidor.', fields: [password], button: 'Entrar', run: () => post('login', { password: password.input.value }) }) };
  },

  setup() {
    const passwords = newPasswords();
    return { el: form({
      title: 'Criar senha', text: `Use pelo menos ${MIN_PASSWORD} caracteres. Só o administrador deve conhecer esta senha.`, fields: passwords.fields, button: 'Criar senha',
      async run() {
        await post('setup', { key, password: passwords.read() });
        key = '';
        // The link only works once. Out of the address bar, it does not stay in the history either.
        history.replaceState(null, '', location.pathname);
      },
    }) };
  },

  /** No password yet, and no key to choose one. */
  closed: () => ({ el: form({ title: 'Painel', text: 'Este painel ainda não tem senha. Abra o link de configuração do servidor para criar uma.', fields: [] }) }),

  panel,
};

// --- the panel ---

/** One element for each item, the same while the item exists: a click or a selection never loses its target. */
function keyed(el, make) {
  const shown = new Map();
  return (items) => {
    for (const [id, one] of shown) {
      if (items.some((x) => x.id === id)) continue;
      shown.delete(id);
      leave(one.el);
    }
    let at = null;
    for (const item of items) {
      let one = shown.get(item.id);
      if (!one) {
        shown.set(item.id, (one = make()));
        one.update(item);
        (at ? at.after.bind(at) : el.prepend.bind(el))(one.el);
        enter(one.el);
      } else {
        one.update(item);
        // What is leaving stays in place until it is gone.
        if (at && at.compareDocumentPosition(one.el) & Node.DOCUMENT_POSITION_PRECEDING) at.after(one.el);
      }
      at = one.el;
    }
  };
}

/** Runs a change and shows it at once, without waiting for the next poll. */
async function act(run, done) {
  try {
    await run();
    if (done) toast(done);
  } catch (e) {
    toast(problem(e));
  }
  await refresh();
}

function memberRow() {
  let m;
  const ball = h('span.dot');
  const name = h('strong');
  const before = h('span.sub');
  const where = h('span.sub');
  const seen = h('span.sub.when');
  const remove = h('button.control.small', { type: 'button', onclick: () => removeMember(m) }, icon('user-x', 18));
  const el = h('li.member', {}, ball, h('span.who', {}, name, before), where, seen, remove);
  return { el, update(next) {
    m = next;
    ball.classList.toggle('on', m.online);
    put(name, m.name || 'Sem nome');
    put(before, m.before.length ? `Antes: ${m.before.join(', ')}` : '');
    put(where, m.client === 'app' ? 'Aplicativo' : 'Navegador');
    put(seen, m.online ? 'Em uma sala' : ago(Date.now() - m.seen));
    if (remove.getAttribute('aria-label') !== `Remover ${m.name}`) remove.setAttribute('aria-label', `Remover ${m.name}`);
  } };
}

function groupCard() {
  let g;
  const name = h('h2');
  const count = h('span.count');
  const keyword = h('span');
  const copy = h('button.keyword', { type: 'button', title: 'Copiar palavra-chave', onclick: () => copyText(g.keyword, 'Palavra-chave copiada') }, keyword, icon('clipboard-list', 16));
  const members = h('ul.members');
  const none = h('p.sub', {}, 'Ninguém entrou neste grupo ainda.');
  const away = h('ul.members');
  const awayTitle = h('span');
  const inactive = h('details.advanced', {}, h('summary', {}, icon('chevron-down', 16), awayTitle), h('p.sub', {}, 'Mais de 7 dias sem acessar. Não ocupam vaga e precisam digitar a palavra-chave para voltar.'), away);
  const [showMembers, showAway] = [members, away].map((el) => keyed(el, memberRow));
  const el = h('section.group-card', {},
    h('header', {}, name, count, h('div.actions', {},
      h('button.btn', { type: 'button', onclick: () => editGroup(g) }, 'Editar'),
      h('button.btn', { type: 'button', onclick: () => removeGroup(g) }, 'Remover'))),
    copy, members, none, inactive);
  return { el, update(next) {
    g = next;
    put(name, g.name);
    put(count, `${g.taken} de ${g.limit}`);
    count.title = `${people(g.taken)} com acesso. Limite: ${g.limit}.`;
    count.classList.toggle('full', g.taken >= g.limit);
    put(keyword, g.keyword);
    const byName = [...g.members].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR') || (a.id < b.id ? -1 : 1));
    const gone = byName.filter((m) => !m.active);
    showMembers(byName.filter((m) => m.active));
    showAway(gone);
    none.hidden = g.members.some((m) => m.active);
    inactive.hidden = !gone.length;
    put(awayTitle, `Inativos (${gone.length})`);
  } };
}

/** A dialog with fields, a place for the error, and Cancel. Nothing in it changes while the panel updates behind. */
function ask({ title, children, button, danger, run, errors = {} }) {
  if (document.querySelector('dialog[open]')) return;
  const error = h('p.error', { role: 'alert' });
  const go = h(`button.btn.${danger ? 'danger' : 'primary'}`, { type: 'submit' }, button);
  const body = h('form.fields', { noValidate: true }, h('h2', {}, title), children, error,
    h('div.actions', {}, h('button.btn', { type: 'button', onclick: () => box.close() }, 'Cancelar'), go));
  body.onsubmit = async (e) => {
    e.preventDefault();
    if (go.disabled) return;
    go.disabled = true;
    error.textContent = '';
    try {
      const done = await run();
      box.close();
      if (done) toast(done);
      refresh();
    } catch (err) {
      error.textContent = errors[err.code] ?? problem(err);
    }
    go.disabled = false;
  };
  const box = dialog(body);
  body.querySelector('input:not([type=checkbox])')?.focus();
}

function editGroup(g) {
  const name = field('Nome', { value: g?.name ?? '', maxLength: 24, autocomplete: 'off', placeholder: 'Ex.: Amigos do jogo' });
  const keyword = field('Palavra-chave', { value: g?.keyword ?? suggestion(), maxLength: 80, autocomplete: 'off', autocapitalize: 'none', spellcheck: false });
  const limit = field('Limite de pessoas', { type: 'number', value: String(g?.limit ?? 10), min: 1, max: 500, step: 1, inputMode: 'numeric' });
  ask({
    title: g ? 'Editar grupo' : 'Adicionar grupo',
    button: g ? 'Salvar' : 'Adicionar',
    children: [name.el, keyword.el, limit.el, h('p.sub', {}, g ? 'Quem já tem acesso continua no grupo, mesmo com outra palavra-chave ou um limite menor.' : 'Envie a palavra-chave para quem vai usar o servidor. Maiúsculas, acentos e espaços não fazem diferença.')],
    async run() {
      const values = { name: name.input.value, keyword: keyword.input.value, limit: Number(limit.input.value) };
      await post('group', g ? { op: 'change', id: g.id, ...values } : { op: 'add', ...values });
      return g ? 'Grupo atualizado' : 'Grupo adicionado';
    },
  });
}

async function removeGroup(g) {
  const all = g.taken;
  const text = all ? `${all === 1 ? '1 pessoa perderá' : `${all} pessoas perderão`} o acesso ao servidor imediatamente.` : 'Ninguém tem acesso por este grupo no momento.'; // english-ok
  if (await confirm({ title: `Remover o grupo ${g.name}?`, text, yes: 'Remover' })) await act(() => post('group', { op: 'remove', id: g.id }), 'Grupo removido');
}

function removeMember(m) {
  const g = latest.groups.find((x) => x.members.some((y) => y.id === m.id));
  if (!g) return;
  const next = field('Nova palavra-chave', { value: suggestion(), maxLength: 80, autocomplete: 'off', autocapitalize: 'none', spellcheck: false });
  next.el.classList.add('expand');
  next.el.hidden = true;
  const change = h('input', { type: 'checkbox', onchange: () => (next.el.hidden = !change.checked) });
  ask({
    title: `Remover ${m.name || 'esta pessoa'}?`,
    button: 'Remover',
    danger: true,
    children: [
      h('p.sub', {}, 'O acesso deste dispositivo será bloqueado imediatamente. Com a palavra-chave atual, a pessoa ainda pode entrar por outro dispositivo.'),
      h('label.switch-row', {}, h('span', {}, 'Alterar também a palavra-chave', h('span.sub', {}, 'Os outros participantes continuam com acesso.')), change),
      next.el,
    ],
    async run() {
      // The keyword first: if it is refused, nothing has changed yet.
      if (change.checked) await post('group', { op: 'change', id: g.id, keyword: next.input.value });
      await post('remove-member', { id: m.id });
      return 'Pessoa removida';
    },
  });
}

function changePassword() {
  const old = passwordField('Senha atual', { autocomplete: 'current-password' });
  const passwords = newPasswords();
  const verb = latest.ready ? 'Alterar senha' : 'Criar senha';
  ask({
    title: verb,
    button: verb,
    children: [
      !host && old.el, passwords.fields.map((f) => f.el),
      h('p.sub', {}, host ? 'Com esta senha, você também abre o painel pelo navegador, no endereço do servidor com /admin no final.' : 'As outras sessões abertas serão encerradas.'),
    ],
    async run() {
      await post('password', { old: old.input.value, password: passwords.read() });
      return latest.ready ? 'Senha alterada' : 'Senha criada';
    },
  });
}

let latest = null;

function panel() {
  const number = (text) => {
    const n = h('strong', {}, '–');
    return { el: h('div', {}, n, h('span.sub', {}, text)), set: (v) => put(n, String(v)) };
  };
  const [rooms, now, all] = ['salas abertas', 'pessoas conectadas', 'pessoas com acesso'].map(number); // english-ok
  const required = toggle({ onchange: async () => {
    const on = required.checked;
    // It only changes on the screen after it changed on the server.
    required.checked = !on;
    const ok = await confirm(on
      ? { title: 'Exigir palavra-chave?', text: 'Quem não estiver em um grupo não poderá criar salas nem entrar nelas. Versões do aplicativo anteriores à 0.6 deixarão de funcionar neste servidor.', yes: 'Exigir', danger: false }
      : { title: 'Liberar o acesso sem palavra-chave?', text: 'Qualquer pessoa com o endereço do servidor poderá criar salas.', yes: 'Liberar' });
    if (ok) await act(() => post('required', { on }));
  } });
  const needed = row('Exigir palavra-chave', 'Só quem estiver em um grupo pode usar o servidor.', required);
  const groups = h('div.groups');
  const showGroups = keyed(groups, groupCard);
  const none = h('p.sub', {}, 'Nenhum grupo. Adicione um para criar a primeira palavra-chave.');
  const state = h('p.state', { role: 'status' });
  const folder = h('code');
  const password = h('button.btn', { type: 'button', onclick: changePassword }, 'Alterar senha');
  const el = h('main.admin', {}, h('div.sheet', {},
    h('header.top', {}, h('img', { src: '/images/icon-192.png', alt: '', width: 40, height: 40 }), h('h1', {}, title), state,
      h('div.actions', {}, password, host ? host.stopButton() : h('button.btn', { type: 'button', onclick: () => act(() => post('logout')) }, 'Sair'))),
    h('div.numbers.three', {}, rooms.el, now.el, all.el),
    host?.hostSection(ask),
    h('div.rows.boxed', {}, needed.el),
    h('header.list', {}, h('h2', {}, 'Grupos'), h('button.btn.primary', { type: 'button', onclick: () => editGroup() }, 'Adicionar grupo')),
    groups, none,
    h('p.sub.fine', {}, 'Grupos, nomes, últimos acessos e a senha deste painel (só um código que não permite descobri-la) ficam no servidor, na pasta ', folder, '. A página pública não tem acesso a ela.'))); // english-ok
  return { el, update(s) {
    latest = s;
    put(folder, s.folder);
    put(password, host ? 'Senha do painel' : 'Alterar senha');
    rooms.set(s.rooms);
    now.set(s.people);
    all.set(s.groups.reduce((n, g) => n + g.taken, 0));
    if (!document.querySelector('dialog[open]')) required.checked = s.required;
    required.disabled = !s.groups.length && !s.required;
    needed.note(required.disabled ? 'Adicione um grupo para poder ativar.' : 'Só quem estiver em um grupo pode usar o servidor.');
    showGroups(s.groups);
    none.hidden = s.groups.length > 0;
  }, connected(ok) {
    el.classList.toggle('offline', !ok);
    state.replaceChildren(...(ok ? [h('span.dot.on'), 'Ao vivo'] : [icon('wifi-off', 16), 'Sem conexão. Tentando novamente…']));
  } };
}

// --- updates ---

const modeOf = (s) => (s.signedIn ? 'panel' : s.ready ? 'login' : s.setup ? 'setup' : 'closed');
let running = null;
let online = null;

function connected(ok) {
  if (online === ok) return;
  online = ok;
  screen.connected?.(ok);
}

/** One request at a time. Whoever asks in the middle of one gets a fresh answer, not the old one. */
function refresh() {
  running = (running ?? Promise.resolve()).then(load, load);
  return running;
}

async function load() {
  let s;
  try {
    s = await post('state', key ? { key } : {});
  } catch (e) {
    if (!screen.mode) show(failed(e));
    return connected(false);
  }
  const mode = modeOf(s);
  if (screen.mode !== mode) {
    for (const d of document.querySelectorAll('dialog[open]')) d.close();
    online = null;
    show({ mode, ...screens[mode]() });
  }
  screen.update?.(s);
  connected(true);
}

const failed = (e) => ({ mode: '', el: h('main.home', {}, h('div.card', {}, h('h1', {}, 'Painel'), h('p.sub', { role: 'alert' }, problem(e)))) });

function show(next) {
  screen = next;
  root.replaceChildren(next.el);
}

document.title = title;
addEventListener('hashchange', () => {
  key = decodeURIComponent(location.hash.slice(1));
  refresh();
});
document.addEventListener('visibilitychange', () => document.hidden || refresh());
refresh();
setInterval(() => document.hidden || refresh(), EVERY_MS);
