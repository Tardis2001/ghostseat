// Runs the server and keeps it up to date, on a machine without a screen. New versions go to the data folder, checked
// against the signing key, and take over when no room is open. The program folder is never touched.
// Usage: node launch.mjs
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const FEED = process.env.GHOSTSEAT_UPDATE_FEED || 'https://github.com/wycktor-dev/ghostseat/releases/latest/download';
const { fileSource, newer, Updates } = await import(existsSync(join(here, 'updates.mjs')) ? './updates.mjs' : '../app/updates.mjs');

const data = (process.env.GHOSTSEAT_DATA_DIR || process.env.GHOSTSEAT_DADOS || join(here, '.data')).replace(/^~(?=\/|$)/, homedir()); // english-ok
const program = join(data, 'program');
const versionOf = (dir) => {
  try {
    return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version;
  } catch {
    return '';
  }
};

/** The newest one between what was installed and what was downloaded. */
function best() {
  let [dir, version] = [here, versionOf(here)];
  for (const name of existsSync(program) ? readdirSync(program) : []) {
    const v = versionOf(join(program, name));
    if (v === name && newer(v, version)) [dir, version] = [join(program, name), v];
  }
  return { dir, version };
}

const log = (line) => console.log(line);
let child = null;
let current = best();
let closing = false;
let quick = 0;

function open() {
  current = best();
  const since = Date.now();
  child = spawn(process.execPath, [join(current.dir, 'server', 'index.mjs')], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'], env: { ...process.env, GHOSTSEAT_DATA_DIR: data } });
  log(`version ${current.version}`);
  child.on('exit', (code, signal) => {
    child = null;
    if (closing) process.exit(0);
    // A downloaded version that cannot stay up is thrown away, and the one before it comes back.
    if (Date.now() - since > 10_000) quick = 0;
    else if (++quick >= 3 && current.dir !== here) {
      log(`version ${current.version} does not stay up: going back`);
      rmSync(current.dir, { recursive: true, force: true });
      quick = 0;
    } else if (quick >= 5) process.exit(1);
    if (signal !== 'SIGTERM') log(`the server closed (${signal ?? code})`);
    setTimeout(open, 500);
  });
}

/** How many rooms are open, or zero if the server does not say. */
const rooms = () => new Promise((resolve) => {
  if (!child?.connected) return resolve(0);
  const timer = setTimeout(resolve, 3000, 0);
  child.once('message', (m) => (clearTimeout(timer), resolve(m?.rooms ?? 0)));
  child.send('count');
});

/** Unpacks next to the others and only then gets its final name: half a version is never used. */
function install(version) {
  return (file) => {
    const to = join(program, version());
    const part = `${to}.part`;
    rmSync(part, { recursive: true, force: true });
    mkdirSync(part, { recursive: true });
    execFileSync('tar', ['-xzf', file, '-C', part, '--strip-components=1']);
    if (versionOf(part) !== version()) throw new Error('unexpected version inside the file');
    rmSync(to, { recursive: true, force: true });
    renameSync(part, to);
    for (const name of readdirSync(program)) if (name !== version()) rmSync(join(program, name), { recursive: true, force: true });
  };
}

if (process.env.GHOSTSEAT_AUTO_UPDATE !== '0' && current.version) {
  const updates = new Updates({ log, onChange: () => {}, source: fileSource({
    feed: FEED,
    key: process.env.GHOSTSEAT_UPDATE_KEY || readFileSync(existsSync(join(here, 'update-key.pub')) ? join(here, 'update-key.pub') : join(here, '../app/update-key.pub'), 'utf8'),
    dir: join(data, 'updates'), platform: 'server', version: () => current.version,
    install: install(() => updates.state.version),
    restart: () => child?.kill(),
  }) });
  updates.start();
  setInterval(async () => {
    if (updates.state.status !== 'ready' || (await rooms())) return;
    log(`changing to version ${updates.state.version}`);
    child?.kill();
    updates.again();
  }, Number(process.env.GHOSTSEAT_TEST_EVERY) || 30_000);
}

for (const s of ['SIGTERM', 'SIGINT']) {
  process.on(s, () => {
    closing = true;
    if (child) child.kill();
    else process.exit(0);
  });
}
open();
