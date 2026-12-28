// The server of the last release gives way to this one, with the same data folder: groups, passes, the panel and the
// rooms in progress go on. The old one comes from its tag, so without the tags (a shallow clone) this is skipped.
import './tmp.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const OLD = 'v0.6.0-beta';
const has = spawnSync('git', ['-C', root, 'rev-parse', '--verify', '-q', `${OLD}^{commit}`]).status === 0;
const PORT = 7893;
const base = `http://127.0.0.1:${PORT}`;
const KEY = 'setup-key-only-for-this-test';
const PASSWORD = 'a long password for the panel';

async function start(dir, data) {
  const child = spawn(process.execPath, [join(dir, 'server/index.mjs')], { cwd: dir, stdio: ['ignore', 'pipe', 'inherit'], env: { PATH: process.env.PATH, HOME: process.env.HOME, PORT, GHOSTSEAT_DADOS: data, GHOSTSEAT_ADMIN_KEY: createHash('sha256').update(KEY).digest('hex') } }); // english-ok
  await new Promise((r) => child.stdout.once('data', r));
  return () => new Promise((r) => (child.once('exit', r), child.kill()));
}

async function post(path, body, { cookie, status = 200 } = {}) {
  const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie && { cookie }) }, body: JSON.stringify(body) });
  const out = await r.json();
  assert.equal(r.status, status, `${path}: ${JSON.stringify(out)}`);
  return { ...out, cookie: r.headers.get('set-cookie')?.split(';')[0] };
}
const sync = (seat, extra) => post('/api/sync', { token: seat.token, boot: seat.boot, rev: seat.rev, ack: 0 }, extra);

test('this server takes over from the last release without losing anything', { skip: !has && 'without the tag of the last release' }, async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'ghostseat-swap-'));
  let stop;
  try {
    const old = join(tmp, 'old');
    const data = join(tmp, 'data');
    mkdirSync(old);
    mkdirSync(data);
    execFileSync('tar', ['-x', '-C', old], { input: execFileSync('git', ['-C', root, 'archive', OLD, 'server', 'web', 'package.json'], { maxBuffer: 1 << 28 }) });
    // As on a server that comes from 0.5: the key of the rooms under its old name.
    writeFileSync(join(data, 'segredo'), 'x'.repeat(43)); // english-ok
    stop = await start(old, data);

    // Before the keyword: a room with someone who has no pass.
    const early = await post('/api/rooms', { name: 'Early', client: 'app' });
    const { cookie } = await post('/api/admin/setup', { key: KEY, password: PASSWORD });
    const { id } = await post('/api/admin/group', { op: 'add', name: 'Friends', keyword: 'green apple', limit: 7 }, { cookie });
    await post('/api/admin/required', { on: true }, { cookie });
    const pass = {};
    for (const name of ['Ana', 'Bia', 'Caio']) pass[name] = (await post('/api/access/enter', { keyword: 'green apple', name, client: 'app', device: createHash('sha256').update(name).digest('hex') })).pass;
    const ana = await post('/api/rooms', { name: 'Ana', client: 'app', pass: pass.Ana, password: 'door' });
    const bia = await post('/api/join', { name: 'Bia', client: 'app', pass: pass.Bia, room: ana.short, password: 'door' });
    const before = await post('/api/admin/state', {}, { cookie });
    await stop();
    const files = ['groups.json', 'admin.json', 'segredo'].map((f) => readFileSync(join(data, f), 'utf8')); // english-ok

    stop = await start(root, data);
    assert.deepEqual(['groups.json', 'admin.json', 'segredo'].map((f) => readFileSync(join(data, f), 'utf8')), files, 'starting changes no file'); // english-ok
    assert.equal(existsSync(join(data, 'secret')), false, 'the key of the rooms is the same');

    // The calls go on: the same room, the same people, the same seats.
    const back = [await sync(ana), await sync(bia), await sync(ana)];
    assert.deepEqual(back[2].members.map((m) => m.name).sort(), ['Ana', 'Bia']);
    assert.equal(back[0].short, ana.short);
    assert.ok(back[0].token && back[1].token, 'renewed for whoever has a pass');
    const alone = await sync(early);
    assert.equal(alone.members.length, 1, 'who was here before the keyword is not dropped');
    assert.equal(alone.token, undefined, 'and the seat is not renewed');

    // The panel: same session, same password, same group, same people.
    const after = await post('/api/admin/state', {}, { cookie });
    assert.equal(after.signedIn, true);
    assert.equal(after.required, true);
    const group = (s) => { const g = s.groups.find((x) => x.id === id); return { ...g, members: g.members.map((m) => [m.id, m.name]).sort() }; };
    assert.deepEqual(group(after), group(before));
    assert.equal(group(after).members.length, 3);
    await post('/api/admin/login', { password: PASSWORD });
    await post('/api/admin/login', { password: 'another password' }, { status: 403 });

    // Whoever was out enters with the pass they had, by the code and the password of the room, and the keyword still opens.
    assert.deepEqual(await post('/api/access', { client: 'app', pass: pass.Caio }), { needed: false, known: true, cookie: undefined });
    await post('/api/join', { name: 'Caio', client: 'app', pass: pass.Caio, room: ana.short, password: 'door' });
    await post('/api/access/enter', { keyword: 'Green Apple', name: 'Davi', client: 'app' });
    await post('/api/rooms', { name: 'Nobody', client: 'app' }, { status: 401 });
  } finally {
    await stop?.();
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
