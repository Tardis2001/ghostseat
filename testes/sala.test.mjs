import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanName, isRoomCode, newRoomCode, Rooms } from '../server/src/rooms.mjs';

const clock = () => {
  const c = () => c.t;
  c.t = 1_000_000;
  return c;
};

const names = (rooms, room) => rooms.list(room).map((m) => m.name);

test('o código da sala é longo e não se repete', () => {
  const all = new Set(Array.from({ length: 2000 }, newRoomCode));
  assert.equal(all.size, 2000);
  for (const c of all) assert.ok(isRoomCode(c), c);
});

test('nomes iguais ganham número e cor diferente', () => {
  const rooms = new Rooms();
  const room = rooms.create();
  const a = rooms.enter(room, { name: 'Jonas', client: 'app' });
  const b = rooms.enter(room, { name: 'jonas', client: 'web' });
  assert.deepEqual(names(rooms, room), ['Jonas', 'jonas (2)']);
  assert.notEqual(a.color, b.color);
  assert.notEqual(a.id, b.id);
  // The free number is used again, and whoever stayed keeps their name.
  rooms.leave(room, a.id);
  rooms.enter(room, { name: 'Jonas', client: 'web' });
  assert.deepEqual(names(rooms, room), ['jonas (2)', 'Jonas']);
});

test('nome não aceita caracteres que bagunçam a tela', () => {
  assert.equal(cleanName('  Ana\u202e\u0000  Lu \n'), 'Ana Lu');
  assert.equal(cleanName('x'.repeat(100)).length, 24);
  assert.equal(cleanName('\u200b'), '');
  assert.equal(cleanName(12), '');
});

test('quem some fica ausente, depois sai, e a sala vazia acaba', () => {
  const now = clock();
  const rooms = new Rooms({ now });
  const room = rooms.create();
  const a = rooms.enter(room, { name: 'Ana', client: 'app' });
  const b = rooms.enter(room, { name: 'Bia', client: 'web' });
  now.t += 50_000;
  rooms.touch(room, b);
  rooms.sweep();
  assert.deepEqual(rooms.list(room).map((m) => m.away), [true, false]);
  rooms.touch(room, a);
  assert.equal(rooms.list(room)[0].away, false);
  now.t += 100_000;
  rooms.touch(room, b);
  now.t += 60_000;
  rooms.sweep();
  assert.deepEqual(names(rooms, room), ['Bia']);
  rooms.leave(room, b.id);
  assert.equal(rooms.size, 0);
});

test('quem volta retoma o lugar, sem virar outra pessoa', () => {
  const rooms = new Rooms();
  const room = rooms.create();
  const a = rooms.enter(room, { name: 'Ana', client: 'app' });
  const again = rooms.enter(room, { id: a.id, name: 'Ana', client: 'app' });
  assert.equal(again, a);
  assert.equal(room.members.size, 1);
});

test('o navegador não transmite a tela, nem pelo estado nem por recado', () => {
  const rooms = new Rooms();
  const room = rooms.create();
  const web = rooms.enter(room, { name: 'Web', client: 'web' });
  const app = rooms.enter(room, { name: 'App', client: 'app' });
  const screen = { w: 1280, h: 720, fps: 60, audio: true, kind: 'screen' };
  assert.throws(() => rooms.setState(room, web, { screen }), { code: 'transmitir_so_no_aplicativo' });
  assert.throws(() => rooms.send(room, web, { n: 1, to: app.id, type: 'answer', media: 'screen' }), { code: 'transmitir_so_no_aplicativo' });
  // The camera can.
  rooms.setState(room, web, { camera: true });
  assert.ok(rooms.send(room, web, { n: 1, to: app.id, type: 'answer', media: 'camera' }));
  rooms.setState(room, app, { screen });
  assert.deepEqual(rooms.list(room)[1].screen, screen);
});

test('recado repetido não chega duas vezes, e o confirmado sai da caixa', () => {
  const rooms = new Rooms();
  const room = rooms.create();
  const a = rooms.enter(room, { name: 'A', client: 'app' });
  const b = rooms.enter(room, { name: 'B', client: 'app' });
  const msg = { n: 1, to: b.id, type: 'watch', media: 'screen', call: 'c1', data: { sdp: 'x' } };
  assert.equal(rooms.send(room, a, msg), true);
  assert.equal(rooms.send(room, a, msg), false);
  assert.equal(rooms.send(room, a, { ...msg, n: 2 }), true);
  assert.deepEqual(rooms.collect(b, null).map((m) => m.seq), [1, 2]);
  assert.deepEqual(rooms.collect(b, 1).map((m) => m.seq), [2]);
  assert.deepEqual(rooms.collect(b, 2), []);
  assert.equal(b.boxBytes, 0);
});

test('a caixa de recados tem limite', () => {
  const rooms = new Rooms();
  const room = rooms.create();
  const a = rooms.enter(room, { name: 'A', client: 'app' });
  const b = rooms.enter(room, { name: 'B', client: 'app' });
  let ok = 0;
  for (let n = 1; n <= 1000; n++) ok += rooms.send(room, a, { n, to: b.id, type: 'candidates', media: 'screen', data: 'x' });
  assert.equal(ok, 400);
  assert.throws(() => rooms.send(room, a, { n: 2000, to: b.id, type: 'watch', media: 'screen', data: 'x'.repeat(70_000) }), { code: 'recado_grande' });
});

test('só quem criou remove, e o removido não volta com o mesmo comprovante', () => {
  const rooms = new Rooms();
  const room = rooms.create();
  const a = rooms.enter(room, { name: 'A', client: 'app' });
  const b = rooms.enter(room, { name: 'B', client: 'web' });
  room.ownerId = a.id;
  assert.throws(() => rooms.remove(room, b, a.id), { code: 'so_quem_criou' });
  rooms.remove(room, a, b.id);
  assert.deepEqual(names(rooms, room), ['A']);
  assert.throws(() => rooms.enter(room, { id: b.id, name: 'B', client: 'web' }), { code: 'removido' });
});

test('há limite de salas e de pessoas', () => {
  const rooms = new Rooms({ maxRooms: 1, maxMembers: 2 });
  const room = rooms.create();
  assert.throws(() => rooms.create(), { code: 'muitas_salas' });
  rooms.enter(room, { name: 'A', client: 'app' });
  rooms.enter(room, { name: 'B', client: 'app' });
  assert.throws(() => rooms.enter(room, { name: 'C', client: 'app' }), { code: 'sala_cheia' });
});
