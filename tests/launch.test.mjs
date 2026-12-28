// The server without a screen: it runs, brings the next version by itself, waits for the rooms to close and changes.
import './tmp.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const node = (...args) => execFileSync(process.execPath, args, { cwd: root });
const until = async (what, fn) => {
  for (const end = Date.now() + 25_000; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
    const v = await Promise.resolve(fn()).catch(() => null);
    if (v) return v;
  }
  throw new Error(`waited too long: ${what}`);
};

test('the server without a screen updates itself when no room is open', { timeout: 90_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ghostseat-launch-'));
  const site = join(dir, 'site');
  mkdirSync(site);
  node('packaging/pack-server.mjs', '1.0.0', dir);
  execFileSync('tar', ['-xzf', 'Ghostseat-Server.tar.gz'], { cwd: dir });
  node('packaging/pack-server.mjs', '1.1.0', site);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  execFileSync(process.execPath, [join(root, 'packaging/sign-update.mjs'), '1.1.0', site], { env: { ...process.env, GHOSTSEAT_UPDATE_ONLY: 'server', GHOSTSEAT_UPDATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }) } });
  const web = createServer((req, res) => {
    const file = join(site, basename(req.url));
    if (existsSync(file)) res.end(readFileSync(file));
    else res.writeHead(404).end();
  });
  await new Promise((r) => web.listen(0, r));

  let out = '';
  const base = 'http://127.0.0.1:7862';
  const child = spawn(process.execPath, [join(dir, 'ghostseat-server/launch.mjs')], { env: {
    ...process.env, PORT: '7862', HOST: '127.0.0.1', GHOSTSEAT_DATA_DIR: join(dir, 'data'), GHOSTSEAT_TEST_EVERY: '300',
    GHOSTSEAT_UPDATE_FEED: `http://localhost:${web.address().port}`, GHOSTSEAT_UPDATE_KEY: publicKey.export({ type: 'spki', format: 'pem' }),
  } });
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => (out += d));
  t.after(async () => {
    child.kill();
    web.close();
    if (child.exitCode === null) await new Promise((r) => child.once('exit', r));
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  const post = async (path, body) => (await fetch(`${base}/api/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', connection: 'close' }, body: JSON.stringify(body) })).json();
  const boot = () => fetch(`${base}/api/health`, { headers: { connection: 'close' } }).then((r) => r.json()).then((r) => r.boot);

  const first = await until('the server to open', boot);
  assert.match(out, /version 1\.0\.0/);
  assert.match(out, /\/admin#\S{20,}/, 'the link that creates the password');
  const room = await post('rooms', { name: 'Ana', client: 'app' });
  await until('the new version to arrive', () => /1\.1\.0 is ready/.test(out));
  // Someone is in a room: it waits.
  for (let i = 0; i < 6; i++) {
    await new Promise((r) => setTimeout(r, 300));
    assert.equal((await post('sync', { token: room.token })).boot, first);
  }
  await post('leave', { token: room.token });
  await until('the new version to open', async () => (await boot()) !== first);
  assert.match(out, /changing to version 1\.1\.0[\s\S]*version 1\.1\.0/);
});
