// Configuration by environment. Everything has a default that works without setting anything.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RANGES } from './room-limits.mjs';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const number = (v, fallback, min, max) => {
  const n = Number.parseInt(v ?? '', 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

const list = (v) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

/** Names up to 0.5, in Portuguese. A server that still uses them keeps working. */
const OLD = {
  SECRET: 'SEGREDO', DATA_DIR: 'DADOS', CREATE_CODE: 'CODIGO_CRIACAO', ADMIN_KEY: 'PAINEL', MAX_ROOMS: 'MAX_SALAS',
  MAX_MEMBERS: 'MAX_PESSOAS', TURN_USER: 'TURN_USUARIO', TURN_PASSWORD: 'TURN_SENHA', PROBE: 'SONDA',
};
const reader = (env) => (name) => env[`GHOSTSEAT_${name}`] || env[`GHOSTSEAT_${OLD[name]}`] || '';

/** Where everything that has to survive an update is kept. */
const dataDir = (get) => get('DATA_DIR').replace(/^~(?=\/|$)/, homedir());

function secret(get) {
  if (get('SECRET').length >= 32) return get('SECRET');
  // Outside the program folder, the secret survives an update that replaces the whole folder.
  const chosen = dataDir(get);
  const places = [join(chosen || join(ROOT, '.data'), 'secret'), join(chosen || join(ROOT, '.dados'), 'segredo')];
  try {
    const file = places.find(existsSync);
    if (file) return readFileSync(file, 'utf8').trim();
    const s = randomBytes(32).toString('base64url');
    mkdirSync(dirname(places[0]), { recursive: true });
    writeFileSync(places[0], s, { mode: 0o600 });
    return s;
  } catch {
    // Read-only disk: the secret is good until the process restarts.
    return randomBytes(32).toString('base64url');
  }
}

export function loadConfig(env = process.env) {
  const get = reader(env);
  const stun = list(get('STUN'));
  const iceServers = [{ urls: stun.length ? stun : ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
  if (get('TURN_URL')) iceServers.push({ urls: list(get('TURN_URL')), username: get('TURN_USER'), credential: get('TURN_PASSWORD') });
  return {
    port: env.PORT || 7800,
    host: env.HOST || undefined,
    secret: secret(get),
    data: dataDir(get) || join(ROOT, '.data'),
    createCode: get('CREATE_CODE'),
    // The digest (SHA-256) of the setup key of the panel. It only opens the choice of the first password.
    setupDigest: get('ADMIN_KEY').trim().toLowerCase(),
    maxRooms: number(get('MAX_ROOMS'), 40, ...RANGES.rooms),
    maxMembers: number(get('MAX_MEMBERS'), 10, ...RANGES.members),
    // The host measuring page, only during tests.
    probe: get('PROBE'),
    iceServers,
  };
}
