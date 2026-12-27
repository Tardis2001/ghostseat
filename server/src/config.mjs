// Configuration by environment. Everything has a default that works without setting anything.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const number = (v, fallback, min, max) => {
  const n = Number.parseInt(v ?? '', 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

const list = (v) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

function secret(env) {
  if (env.GHOSTSEAT_SEGREDO?.length >= 32) return env.GHOSTSEAT_SEGREDO;
  // Outside the program folder, the secret survives an update that replaces the whole folder.
  const dir = env.GHOSTSEAT_DADOS?.replace(/^~(?=\/|$)/, homedir()) || join(ROOT, '.dados');
  const file = join(dir, 'segredo');
  try {
    if (existsSync(file)) return readFileSync(file, 'utf8').trim();
    const s = randomBytes(32).toString('base64url');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, s, { mode: 0o600 });
    return s;
  } catch {
    // Read-only disk: the secret is good until the process restarts.
    return randomBytes(32).toString('base64url');
  }
}

export function loadConfig(env = process.env) {
  const stun = list(env.GHOSTSEAT_STUN);
  const iceServers = [{ urls: stun.length ? stun : ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
  if (env.GHOSTSEAT_TURN_URL) {
    iceServers.push({ urls: list(env.GHOSTSEAT_TURN_URL), username: env.GHOSTSEAT_TURN_USUARIO ?? '', credential: env.GHOSTSEAT_TURN_SENHA ?? '' });
  }
  return {
    port: env.PORT || 7800,
    host: env.HOST || undefined,
    secret: secret(env),
    createCode: env.GHOSTSEAT_CODIGO_CRIACAO || '',
    // The digest (SHA-256) of the key of the owner's page. Empty: the page is off.
    usageKey: (env.GHOSTSEAT_PAINEL ?? '').trim().toLowerCase(),
    maxRooms: number(env.GHOSTSEAT_MAX_SALAS, 40, 1, 1000),
    maxMembers: number(env.GHOSTSEAT_MAX_PESSOAS, 10, 2, 30),
    // The host measuring page, only during tests.
    probe: env.GHOSTSEAT_SONDA || '',
    iceServers,
  };
}
