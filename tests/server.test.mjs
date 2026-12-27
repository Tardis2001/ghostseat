import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, test } from 'node:test';
import { APP_ORIGIN, createApp } from '../server/src/app.mjs';
import { readFrame } from '../server/src/wake.mjs';

const SECRET = 'secret-only-for-the-tests-0123456789';
const open = [];

async function start(extra = {}, port = 0) {
  const app = createApp({ secret: SECRET, createCode: '', maxRooms: 40, maxMembers: 10, iceServers: [], ...extra });
  await new Promise((r) => app.server.listen(port, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const post = async (path, body, headers = {}) => {
    const r = await fetch(base + path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', connection: 'close', ...headers } });
    return { status: r.status, headers: r.headers, ...(await r.json()) };
  };
  const stop = () => new Promise((r) => (app.server.close(r), app.server.closeAllConnections()));
  open.push(stop);
  return { ...app, base, post, stop, port: app.server.address().port };
}
after(() => Promise.all(open.map((s) => s())));

const asApp = { origin: APP_ORIGIN };

test('create, join with a password and exchange messages', async () => {
  const { post } = await start();
  const a = await post('/api/rooms', { name: 'Ana', password: 'gato', client: 'app' }, asApp);
  assert.equal(a.status, 200);
  assert.deepEqual(await post('/api/look', { room: a.room }).then(({ exists, password }) => ({ exists, password })), { exists: true, password: true });
  assert.equal((await post('/api/join', { room: a.room, name: 'Bia' })).code, 'password_needed');
  assert.equal((await post('/api/join', { room: a.room, name: 'Bia', password: 'cão' })).code, 'wrong_password');
  const b = await post('/api/join', { room: a.room, name: 'Bia', password: 'gato' });
  assert.equal(b.members.length, 2);
  await post('/api/sync', { token: b.token, send: [{ n: 1, to: a.me, type: 'watch', media: 'screen', call: 'k', data: { sdp: 'oferta' } }] });
  const s = await post('/api/sync', { token: a.token, boot: a.boot, rev: a.rev, ack: 0 });
  assert.equal(s.messages[0].data.sdp, 'oferta');
  assert.equal(s.messages[0].from, b.me);
  assert.equal(s.members.length, 2);
  const s2 = await post('/api/sync', { token: a.token, boot: s.boot, rev: s.rev, ack: s.messages[0].seq });
  assert.deepEqual(s2.messages, []);
  assert.equal(s2.members, undefined);
});

test('a page cannot pass for the app', async () => {
  const { post } = await start();
  const screen = { w: 1280, h: 720, fps: 60, audio: false, kind: 'screen' };
  const page = await post('/api/rooms', { name: 'X', client: 'app' }, { origin: 'https://exemplo.com' });
  assert.equal(page.members[0].client, 'web');
  assert.equal((await post('/api/sync', { token: page.token, state: { screen } })).code, 'stream_only_in_app');
  const app = await post('/api/rooms', { name: 'X', client: 'app' }, asApp);
  assert.equal(app.headers.get('access-control-allow-origin'), APP_ORIGIN);
  assert.equal((await post('/api/sync', { token: app.token, state: { screen } })).members[0].screen.w, 1280);
});

test('the server restarts and the room rebuilds itself, with the same password and seats', async () => {
  const one = await start();
  const a = await one.post('/api/rooms', { name: 'Jonas', password: 'gato', client: 'app' }, asApp);
  const b = await one.post('/api/join', { room: a.room, name: 'Jonas', password: 'gato' });
  await one.stop();
  const two = await start({}, one.port);
  // Whoever did not create the room comes back first.
  const sb = await two.post('/api/sync', { token: b.token, boot: b.boot, rev: b.rev, ack: 5 });
  assert.notEqual(sb.boot, b.boot);
  assert.equal(sb.members[0].name, 'Jonas (2)');
  assert.ok(sb.token);
  const state = { screen: { w: 1280, h: 720, fps: 60, audio: true, kind: 'window' } };
  const sa = await two.post('/api/sync', { token: a.token, boot: a.boot, rev: a.rev, ack: 3, state });
  assert.deepEqual(sa.members.map((m) => [m.id, m.name, m.owner]), [[b.me, 'Jonas (2)', false], [a.me, 'Jonas', true]]);
  assert.equal(sa.members[1].screen.h, 720);
  assert.equal((await two.post('/api/join', { room: a.room, name: 'C', password: 'errada' })).code, 'wrong_password');
  assert.equal((await two.post('/api/join', { room: a.room, name: 'C', password: 'gato' })).status, 200);
});

test('a token from another server is not valid', async () => {
  const one = await start();
  const two = await start({ secret: 'outro-segredo-0123456789-0123456789' });
  const a = await one.post('/api/rooms', { name: 'A' });
  assert.equal((await two.post('/api/sync', { token: a.token })).code, 'bad_token');
  assert.equal((await one.post('/api/sync', { token: a.token.slice(0, 50) + (a.token[50] === 'x' ? 'y' : 'x') + a.token.slice(51) })).code, 'bad_token');
});

test('a wrong password many times blocks the tries', async () => {
  const { post } = await start();
  const a = await post('/api/rooms', { name: 'A', password: 'certa' });
  let last;
  for (let i = 0; i < 9; i++) last = await post('/api/join', { room: a.room, name: 'B', password: `errada${i}` });
  assert.equal(last.code, 'slow_down');
  assert.equal((await post('/api/join', { room: a.room, name: 'B', password: 'certa' })).code, 'slow_down');
});

test('the bell rings when there is news, and only for who has a token', async () => {
  const { base, post } = await start();
  const a = await post('/api/rooms', { name: 'A', client: 'app' }, asApp);
  const b = await post('/api/join', { room: a.room, name: 'B' });
  const ring = async (hello) => {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/api/wake`);
    const heard = { n: 0, closed: false };
    ws.onmessage = () => heard.n++;
    ws.onclose = () => (heard.closed = true);
    await new Promise((r) => (ws.onopen = r));
    ws.send(hello);
    await new Promise((r) => setTimeout(r, 80));
    return { ws, heard };
  };
  const good = await ring(a.token);
  assert.equal(good.heard.n, 1);
  await post('/api/sync', { token: b.token, send: [{ n: 1, to: a.me, type: 'watch', media: 'screen', data: 1 }] });
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(good.heard.n, 2);
  assert.equal((await ring('mentira')).heard.closed, true);
  assert.equal((await ring('x'.repeat(5000))).heard.closed, true);
  good.ws.close();
});

test('the bell reads split frames and refuses strange ones', () => {
  const text = Buffer.from([0x81, 0x82, 1, 2, 3, 4, 'o'.charCodeAt() ^ 1, 'i'.charCodeAt() ^ 2]);
  for (let i = 0; i < text.length; i++) assert.equal(readFrame(text.subarray(0, i)), null);
  const f = readFrame(Buffer.concat([text, text]));
  assert.equal(f.data.toString(), 'oi');
  assert.equal(f.size, text.length);
  assert.throws(() => readFrame(Buffer.from([0x81, 0x02, 0, 0])), 'no mask');
  assert.throws(() => readFrame(Buffer.from([0x01, 0x82, 0, 0])), 'split into many frames');
  assert.throws(() => readFrame(Buffer.from([0x81, 0xff, 0, 0])), 'grande demais');
});

test('whoever is removed gets to know and does not come back', async () => {
  const { post } = await start();
  const a = await post('/api/rooms', { name: 'A', client: 'app' }, asApp);
  const b = await post('/api/join', { room: a.room, name: 'B' });
  assert.equal((await post('/api/remove', { token: b.token, id: a.me })).code, 'only_the_owner');
  assert.equal((await post('/api/remove', { token: a.token, id: b.me })).ok, true);
  assert.equal((await post('/api/sync', { token: b.token, boot: b.boot })).code, 'removed');
});

test('the room goes away when everyone leaves', async () => {
  const { post, rooms } = await start();
  const a = await post('/api/rooms', { name: 'A' });
  await post('/api/leave', { token: a.token });
  assert.equal(rooms.size, 0);
  assert.equal((await post('/api/join', { room: a.room, name: 'B' })).code, 'room_not_found');
});

test('code to create rooms, when on', async () => {
  const { post } = await start({ createCode: 'amigos' });
  assert.equal((await post('/api/rooms', { name: 'A' })).code, 'create_code_needed');
  assert.equal((await post('/api/rooms', { name: 'A', createCode: 'amigos' })).status, 200);
});

test('the page opens at the home and at the room link, with protection', async () => {
  const { base } = await start();
  for (const p of ['/', '/s/abcd-efgh-jkmn']) {
    const r = await fetch(base + p);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
  }
  for (const [file, type] of [['/images/favicon.svg', 'image/svg+xml'], ['/manifest.webmanifest', 'application/manifest+json'], ['/fonts/inter.woff2', 'font/woff2']]) {
    const r = await fetch(base + file);
    assert.equal(r.status, 200, file);
    assert.equal(r.headers.get('content-type'), type);
  }
  assert.equal((await fetch(`${base}/../server/index.mjs`)).status, 404);
  assert.equal((await fetch(`${base}/api/xyz`)).status, 404);
  assert.equal((await fetch(`${base}/api/rooms`, { method: 'POST', body: 'x'.repeat(300_000) })).status, 413);
});

test("the owner's page shows only two numbers, and only with the key", async () => {
  const usageKey = createHash('sha256').update('test-key').digest('hex');
  const { post, base } = await start({ usageKey });
  const a = await post('/api/rooms', { name: 'Ana' });
  await post('/api/join', { room: a.room, name: 'Bia' });
  await post('/api/rooms', { name: 'Caio' });
  const seen = await fetch(`${base}/api/usage`, { method: 'POST', body: JSON.stringify({ key: 'test-key' }) });
  assert.deepEqual(await seen.json(), { rooms: 2, people: 3 });
  assert.equal((await post('/api/usage', { key: usageKey })).status, 403, 'the digest cannot work as a key');
  for (let i = 0; i < 5; i++) await post('/api/usage', { key: `tentativa ${i}` });
  assert.equal((await post('/api/usage', { key: 'outra' })).status, 429);
  assert.equal((await fetch(`${base}/painel`)).status, 200);
  const off = await start();
  assert.equal((await off.post('/api/usage', { key: '' })).status, 404);
});

test('whoever drops shows as away within seconds, and comes back to the same place', async () => {
  let clock = 1_000_000;
  const app = createApp({ secret: SECRET, createCode: '', maxRooms: 40, maxMembers: 10, iceServers: [] }, { now: () => clock });
  const { rooms } = app;
  const room = rooms.create();
  const a = rooms.enter(room, { name: 'Ana', client: 'app' });
  const b = rooms.enter(room, { name: 'Bia', client: 'web' });
  rooms.hungUp(b.id);
  clock += 2000;
  rooms.touch(room, a);
  rooms.touch(room, b);
  rooms.hungUp(b.id);
  clock += 7000;
  rooms.touch(room, a);
  rooms.sweep();
  assert.deepEqual(rooms.list(room).map((m) => m.away), [false, true]);
  assert.deepEqual(rooms.count(), { rooms: 1, people: 1 });
  rooms.touch(room, b);
  rooms.sweep();
  assert.equal(rooms.list(room)[1].away, false);
  rooms.hungUp(b.id);
  clock += 61_000;
  rooms.touch(room, a);
  rooms.sweep();
  assert.equal(room.members.size, 1);
});

test('join by the short code, typed in any way, with a password and after a restart', async () => {
  const one = await start();
  const a = await one.post('/api/rooms', { name: 'Ana', password: 'gato', client: 'app' }, asApp);
  assert.match(a.short, /^[bcdfghjkmnpqrstvwxyz2-9]{6}$/);
  const typed = ` ${a.short.slice(0, 3).toUpperCase()}-${a.short.slice(3)} `;
  assert.equal((await one.post('/api/look', { room: typed })).password, true);
  assert.equal((await one.post('/api/join', { room: typed, name: 'Bia' })).code, 'password_needed');
  const b = await one.post('/api/join', { room: typed, name: 'Bia', password: 'gato' });
  assert.equal(b.room, a.room);
  await one.stop();
  const two = await start({}, one.port);
  const back = await two.post('/api/sync', { token: a.token, boot: a.boot });
  assert.equal(back.short, a.short);
  assert.equal((await two.post('/api/join', { room: a.short, name: 'Caio', password: 'gato' })).room, a.room);
  await two.post('/api/leave', { token: a.token });
  for (const m of two.rooms.list(two.rooms.get(a.room))) two.rooms.leave(two.rooms.get(a.room), m.id);
  assert.equal((await two.post('/api/look', { room: a.short })).code, 'code_not_found', 'the code ends with the room');
});

test('whoever tries to guess the short code is blocked, and the link still works', async () => {
  const { post } = await start();
  const a = await post('/api/rooms', { name: 'Ana' });
  const from = (ip) => ({ 'x-forwarded-for': ip });
  const guess = (i, ip) => post('/api/look', { room: `bcd${String(222 + i).replace(/[01]/g, '2')}` }, from(ip));
  for (let i = 0; i < 8; i++) assert.equal((await guess(i, '192.0.2.1')).code, 'code_not_found');
  assert.equal((await guess(9, '192.0.2.1')).code, 'slow_down');
  assert.equal((await post('/api/join', { room: a.short, name: 'X' }, from('192.0.2.1'))).code, 'slow_down', 'not even a right one, after missing so much');
  assert.equal((await post('/api/join', { room: a.short, name: 'Bia' }, from('192.0.2.2'))).status, 200, 'the others go on as usual');
  assert.equal((await post('/api/join', { room: a.room, name: 'Caio' }, from('192.0.2.1'))).status, 200, 'pelo link, entra');
  // Coming from many places, the limit is the server's.
  for (let i = 0; i < 60; i++) await guess(i, `192.0.2.${10 + i}`);
  assert.equal((await post('/api/look', { room: a.short }, from('192.0.2.200'))).code, 'slow_down');
  assert.equal((await post('/api/look', { room: a.room }, from('192.0.2.200'))).exists, true);
});

test('the room timer is the same for who arrives later, and goes on after a restart', async () => {
  let clock = 1_800_000_000_000;
  const boot = async (port = 0) => {
    const app = createApp({ secret: SECRET, createCode: '', maxRooms: 40, maxMembers: 10, iceServers: [] }, { now: () => clock });
    await new Promise((r) => app.server.listen(port, '127.0.0.1', r));
    const at = app.server.address().port;
    const post = async (path, body) => (await fetch(`http://127.0.0.1:${at}${path}`, { method: 'POST', body: JSON.stringify(body), headers: { connection: 'close' } })).json();
    const stop = () => new Promise((r) => (app.server.close(r), app.server.closeAllConnections()));
    open.push(stop);
    return { post, stop, at };
  };
  const one = await boot();
  const a = await one.post('/api/rooms', { name: 'Ana' });
  assert.equal(a.age, 0);
  clock += 90_000;
  assert.equal((await one.post('/api/join', { room: a.room, name: 'Bia' })).age, 90_000);
  await one.stop();
  clock += 5000;
  const two = await boot(one.at);
  assert.equal((await two.post('/api/sync', { token: a.token, boot: a.boot })).age, 95_000);
});
