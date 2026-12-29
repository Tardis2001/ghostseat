import './tmp.mjs';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parseInfo } from '../app/sandbox.mjs';
import { fileSource, newer, readManifest, replaceFile, Updates } from '../app/updates.mjs';

const keys = () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return { key: publicKey.export({ type: 'spki', format: 'pem' }), privateKey };
};

test('which version is later', () => {
  const order = ['0.4.0', '0.5.0-alpha', '0.5.0-beta', '0.5.0-beta.2', '0.5.0-beta.10', '0.5.0', '0.5.1', '0.10.0', '1.0.0'];
  for (let i = 0; i < order.length; i++) for (let j = 0; j < order.length; j++) assert.equal(newer(order[i], order[j]), i > j, `${order[i]} > ${order[j]}`);
  for (const bad of ['', null, 'latest', '1.0']) assert.equal(newer(bad, '0.1.0'), false);
  assert.equal(newer('v0.6.0', '0.5.0'), true);
});

test('only a list signed by our key is read', () => {
  const [ours, other] = [keys(), keys()];
  const bytes = Buffer.from(JSON.stringify({ version: '1.0.0', files: {} }));
  const signature = sign(null, bytes, ours.privateKey).toString('base64');
  assert.equal(readManifest(bytes, signature, ours.key).version, '1.0.0');
  assert.throws(() => readManifest(bytes, signature, other.key), /signature/);
  assert.throws(() => readManifest(Buffer.from(bytes.toString().replace('1.0.0', '9.0.0')), signature, ours.key), /signature/);
  assert.throws(() => readManifest(bytes, '', ours.key));
});

/** A release server with one file, and a source that reads it. */
async function release(t, { version = '1.1.0', body = Buffer.from('new version'), lie = {}, slow = false } = {}) {
  const { key, privateKey } = keys();
  const dir = mkdtempSync(join(tmpdir(), 'ghostseat-updates-'));
  const file = { name: 'app.bin', size: body.length, sha256: createHash('sha256').update(body).digest('hex'), ...lie };
  const list = Buffer.from(JSON.stringify({ version, files: { here: file } }));
  const served = { '/update.json': list, '/update.json.sig': sign(null, list, privateKey).toString('base64'), '/app.bin': body };
  const asked = [];
  const server = createServer((req, res) => {
    asked.push(req.url);
    if (slow && req.url === '/app.bin') return void res.writeHead(200).write(body.subarray(0, 3));
    res.writeHead(served[req.url] ? 200 : 404).end(served[req.url]);
  });
  await new Promise((r) => server.listen(0, r));
  const events = [];
  const source = fileSource({ feed: `http://localhost:${server.address().port}`, key, dir, platform: 'here', version: () => '1.0.0', install: (f) => events.push(['install', readFileSync(f, 'utf8')]), restart: (f) => events.push(['restart', existsSync(f)]), quit: () => events.push(['quit']) });
  const states = [];
  const updates = new Updates({ source, onChange: (s) => states.push(s.status) });
  t.after(() => (updates.quit(), server.closeAllConnections(), server.close(), rmSync(dir, { recursive: true, force: true })));
  return { updates, states, events, dir, asked };
}

test('a new version arrives, is checked and waits for the person', async (t) => {
  const { updates, states, events, asked } = await release(t);
  await updates.check();
  assert.deepEqual([updates.state.status, updates.state.version], ['ready', '1.1.0']);
  assert.deepEqual([...new Set(states)], ['checking', 'downloading', 'ready']);
  assert.deepEqual(events, [['install', 'new version']]);
  await updates.check();
  assert.equal(asked.length, 3, 'a ready version is not downloaded again');
  updates.restart();
  assert.deepEqual(events.at(-1), ['restart', true]);
  updates.quit();
  assert.equal(events.length, 2, 'restarting already installs it')
});

test('the same or an older version changes nothing', async (t) => {
  for (const version of ['1.0.0', '0.9.0', '1.0.0-beta']) {
    const { updates, events } = await release(t, { version });
    await updates.check();
    assert.equal(updates.state.status, 'latest');
    updates.quit();
    assert.deepEqual(events, []);
  }
});

test('a file that is not the promised one is thrown away', async (t) => {
  for (const lie of [{ sha256: 'a'.repeat(64) }, { size: 4 }, { name: '../app.bin' }]) {
    const { updates, events, dir } = await release(t, { lie });
    await updates.check();
    assert.equal(updates.state.status, 'failed', JSON.stringify(lie));
    assert.deepEqual(events, []);
    assert.equal(existsSync(join(dir, 'app.bin')), false);
    updates.restart();
    updates.quit();
    assert.deepEqual(events, []);
  }
});

test('in a room it looks and says so, but nothing is downloaded, and one in progress stops', async (t) => {
  const { updates, asked, states } = await release(t, { slow: true });
  updates.setBusy(true);
  await updates.check();
  assert.deepEqual([updates.state.status, updates.state.version, asked.includes('/app.bin')], ['waiting', '1.1.0', false]);
  await updates.check();
  assert.deepEqual(states, ['checking', 'waiting', 'checking', 'waiting'], 'every click gets an answer');
  updates.setBusy(false);
  const running = updates.check();
  while (updates.state.status !== 'downloading' || !asked.includes('/app.bin')) await new Promise((r) => setTimeout(r, 5));
  updates.setBusy(true);
  await running;
  assert.equal(updates.state.status, 'idle');
});

test('a search that never answers ends, and the next one works', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let hang = true;
  const source = { find: (signal) => (hang ? new Promise((_r, no) => signal.addEventListener('abort', () => no(signal.reason))) : null) };
  const updates = new Updates({ source, onChange: () => {} });
  const first = updates.check();
  t.mock.timers.tick(30_000);
  await first;
  assert.equal(updates.state.status, 'failed');
  hang = false;
  await updates.check();
  assert.equal(updates.state.status, 'latest');
});

test('an AppImage is swapped in place', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ghostseat-updates-'));
  const [from, to] = [join(dir, 'new'), join(dir, 'My App (1).AppImage')];
  writeFileSync(from, 'new');
  writeFileSync(to, 'old');
  replaceFile(from, to);
  assert.equal(readFileSync(to, 'utf8'), 'new');
  if (process.platform !== 'win32') assert.equal(statSync(to).mode & 0o777, 0o755);
  rmSync(dir, { recursive: true });
});

test('a copy that cannot update itself says so', async () => {
  const updates = new Updates({ source: null, onChange: () => assert.fail() });
  updates.start();
  await updates.check();
  updates.quit();
  assert.equal(updates.state.status, 'off');
});

test('the sandbox file is read', () => {
  const info = parseInfo('[Application]\nname=x\n\n[Instance]\ninstance-id=123\napp-path=/a/b=c/files\napp-commit=abc\n');
  assert.deepEqual([info['instance-id'], info['app-path'], info['app-commit']], ['123', '/a/b=c/files', 'abc']);
});
