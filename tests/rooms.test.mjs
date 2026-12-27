import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanName, isRoomCode, newRoomCode, Rooms } from '../server/src/rooms.mjs';

const clock = () => {
  const c = () => c.t;
  c.t = 1_000_000;
  return c;
};

const names = (rooms, room) => rooms.list(room).map((m) => m.name);

test('the room code is long and does not repeat', () => {
  const all = new Set(Array.from({ length: 2000 }, newRoomCode));
  assert.equal(all.size, 2000);
  for (const c of all) assert.ok(isRoomCode(c), c);
});

test('equal names get a number and another colour', () => {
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

test('names do not accept characters that mess up the screen', () => {
  assert.equal(cleanName('  Ana\u202e\u0000  Lu \n'), 'Ana Lu');
  assert.equal(cleanName('x'.repeat(100)).length, 24);
  assert.equal(cleanName('\u200b'), '');
  assert.equal(cleanName(12), '');
});

test('whoever goes missing is away, then out, and the empty room ends', () => {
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

test('whoever comes back takes the same place, without becoming someone else', () => {
  const rooms = new Rooms();
  const room = rooms.create();
  const a = rooms.enter(room, { name: 'Ana', client: 'app' });
  const again = rooms.enter(room, { id: a.id, name: 'Ana', client: 'app' });
  assert.equal(again, a);
  assert.equal(room.members.size, 1);
});

test('the browser does not stream the screen, by state or by message', () => {
  const rooms = new Rooms();
  const room = rooms.create();
  const web = rooms.enter(room, { name: 'Web', client: 'web' });
  const app = rooms.enter(room, { name: 'App', client: 'app' });
  const screen = { w: 1280, h: 720, fps: 60, audio: true, kind: 'screen' };
  assert.throws(() => rooms.setState(room, web, { screen }), { code: 'stream_only_in_app' });
  assert.throws(() => rooms.send(room, web, { n: 1, to: app.id, type: 'answer', media: 'screen' }), { code: 'stream_only_in_app' });
  // The camera can.
  rooms.setState(room, web, { camera: true });
  assert.ok(rooms.send(room, web, { n: 1, to: app.id, type: 'answer', media: 'camera' }));
  rooms.setState(room, app, { screen });
  assert.deepEqual(rooms.list(room)[1].screen, screen);
});

test('a repeated message does not arrive twice, and a confirmed one leaves the box', () => {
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

test('the message box has a limit', () => {
  const rooms = new Rooms();
  const room = rooms.create();
  const a = rooms.enter(room, { name: 'A', client: 'app' });
  const b = rooms.enter(room, { name: 'B', client: 'app' });
  let ok = 0;
  for (let n = 1; n <= 1000; n++) ok += rooms.send(room, a, { n, to: b.id, type: 'candidates', media: 'screen', data: 'x' });
  assert.equal(ok, 400);
  assert.throws(() => rooms.send(room, a, { n: 2000, to: b.id, type: 'watch', media: 'screen', data: 'x'.repeat(70_000) }), { code: 'message_too_large' });
});

test('only the creator removes, and the removed one does not come back with the same token', () => {
  const rooms = new Rooms();
  const room = rooms.create();
  const a = rooms.enter(room, { name: 'A', client: 'app' });
  const b = rooms.enter(room, { name: 'B', client: 'web' });
  room.ownerId = a.id;
  assert.throws(() => rooms.remove(room, b, a.id), { code: 'only_the_owner' });
  rooms.remove(room, a, b.id);
  assert.deepEqual(names(rooms, room), ['A']);
  assert.throws(() => rooms.enter(room, { id: b.id, name: 'B', client: 'web' }), { code: 'removed' });
});

test('there is a limit of rooms and people', () => {
  const rooms = new Rooms({ maxRooms: 1, maxMembers: 2 });
  const room = rooms.create();
  assert.throws(() => rooms.create(), { code: 'too_many_rooms' });
  rooms.enter(room, { name: 'A', client: 'app' });
  rooms.enter(room, { name: 'B', client: 'app' });
  assert.throws(() => rooms.enter(room, { name: 'C', client: 'app' }), { code: 'room_full' });
});

test('the list says who watches whom, and only people who are there', () => {
  const rooms = new Rooms();
  const room = rooms.create();
  const [a, b] = ['A', 'B'].map((name) => rooms.enter(room, { name, client: 'web' }));
  const rev = room.rev;
  rooms.setState(room, b, { watching: [a.id, a.id, b.id, 'someone else', 7] });
  assert.deepEqual(rooms.list(room).map((m) => m.watching), [[], [a.id]]);
  assert.ok(room.rev > rev);
  rooms.setState(room, b, {});
  assert.deepEqual(b.watching, []);
});
