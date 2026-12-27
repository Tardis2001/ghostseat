// Configuração pelo ambiente. Tudo tem um padrão que funciona sem configurar nada.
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
  // Fora da pasta do programa, o segredo sobrevive a uma atualização que troca a pasta inteira.
  const dir = env.GHOSTSEAT_DADOS?.replace(/^~(?=\/|$)/, homedir()) || join(ROOT, '.dados');
  const file = join(dir, 'segredo');
  try {
    if (existsSync(file)) return readFileSync(file, 'utf8').trim();
    const s = randomBytes(32).toString('base64url');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, s, { mode: 0o600 });
    return s;
  } catch {
    // Disco só de leitura: o segredo vale até o processo reiniciar.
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
    // O resumo (SHA-256) da chave da página do dono. Vazio: a página fica desligada.
    usageKey: (env.GHOSTSEAT_PAINEL ?? '').trim().toLowerCase(),
    maxRooms: number(env.GHOSTSEAT_MAX_SALAS, 40, 1, 1000),
    maxMembers: number(env.GHOSTSEAT_MAX_PESSOAS, 10, 2, 30),
    // Página de medições da hospedagem, só durante os testes.
    probe: env.GHOSTSEAT_SONDA || '',
    iceServers,
  };
}
