// The signaling server: creates rooms, checks passwords and relays the connection data.
// The video never goes through here.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { ROOT } from './config.mjs';
import { RateLimiter } from './limits.mjs';
import { checkPassword, cleanName, hashPassword, isRoomCode, readShortCode, RoomError, Rooms } from './rooms.mjs';
import { loadStatic, sendStatic } from './static.mjs';
import { Tokens } from './token.mjs';
import { attachWake } from './wake.mjs';

/** Origin of the interface inside the app (app/main.mjs). */
export const APP_ORIGIN = 'app://ghostseat';

const MAX_BODY = 256 * 1024;
const TOKEN_AGE = 24 * 3600_000;
const MAX_PASSWORD = 64;

/** Up to 0.5 the app only understands these, in `error`. They can go once nobody uses it anymore. */
const LEGACY = {
  name_missing: 'falta_nome', room_not_found: 'sala_nao_existe', code_not_found: 'codigo_nao_existe', password_needed: 'precisa_senha', // english-ok
  wrong_password: 'senha_errada', room_full: 'sala_cheia', too_many_rooms: 'muitas_salas', slow_down: 'devagar', // english-ok
  create_code_needed: 'precisa_codigo', removed: 'removido', room_ended: 'sala_acabou', bad_token: 'comprovante_invalido', // english-ok
};

export function createApp(config, { now = Date.now, web = join(ROOT, 'web') } = {}) {
  const boot = randomBytes(6).toString('base64url');
  const startedAt = now();
  const tokens = new Tokens(config.secret);
  const limiter = new RateLimiter({ now });
  const rooms = new Rooms({ now, maxRooms: config.maxRooms, maxMembers: config.maxMembers });
  const files = loadStatic(web);

  const token = (room, m) =>
    tokens.seal({ r: room.code, s: room.short, a: room.createdAt, p: room.password, o: room.ownerId, m: m.id, b: m.base, n: m.n, c: m.color, k: m.client, t: now() });

  /** Who it is, by the seat token. Rebuilds the room when the process restarted in the middle. */
  function seat(raw) {
    const t = tokens.open(raw);
    if (!t) throw new RoomError('bad_token', 401);
    if (now() - t.t > TOKEN_AGE) throw new RoomError('room_ended', 410);
    const room = rooms.get(t.r) ?? rooms.create({ code: t.r, short: t.s, createdAt: t.a, password: t.p, ownerId: t.o });
    const member = rooms.enter(room, { id: t.m, name: t.b, client: t.k, order: { n: t.n, color: t.c } });
    return { room, member };
  }

  const welcome = (room, m) => ({
    boot,
    room: room.code,
    short: room.short,
    age: rooms.age(room),
    me: m.id,
    token: token(room, m),
    ice: config.iceServers,
    rev: room.rev,
    members: rooms.list(room),
  });

  function limit(scope, who, max, windowMs) {
    if (!limiter.take(scope, who, max, windowMs)) throw new RoomError('slow_down', 429);
  }

  /**
   * The room by the code in the link or by the short one. The short one is easy to dictate and, for that, easier to
   * guess: mistakes are limited per person and for the whole server. Whoever comes by the link is never blocked by it.
   */
  function findRoom(req, raw) {
    if (isRoomCode(raw)) return rooms.get(raw);
    const short = readShortCode(raw);
    if (!short) {
      // Six characters with a letter we do not use: it is a code, just a wrong one.
      if (/^[a-z0-9]{6}$/i.test(String(raw ?? '').replace(/[\s.-]/g, ''))) throw new RoomError('code_not_found', 404);
      return undefined;
    }
    const limits = [['short', req.who, 8, 60_000], ['short-hour', req.who, 40, 3600_000], ['short-all', '*', 60, 60_000]];
    if (!limits.every(([scope, who, max]) => limiter.allows(scope, who, max))) throw new RoomError('slow_down', 429);
    const room = rooms.byShort(short);
    if (room) return room;
    for (const l of limits) limiter.take(...l);
    throw new RoomError('code_not_found', 404);
  }

  const api = {
    async 'POST /api/rooms'(req, body) {
      limit('create', req.who, 8);
      if (config.createCode) {
        limit('create-code', req.who, 6);
        if (body.createCode !== config.createCode) throw new RoomError('create_code_needed', 403);
      }
      const name = cleanName(body.name);
      if (!name) throw new RoomError('name_missing');
      const password = typeof body.password === 'string' && body.password ? await hashPassword(body.password.slice(0, MAX_PASSWORD)) : null;
      const room = rooms.create({ password });
      const m = rooms.enter(room, { name, client: clientOf(req, body) });
      room.ownerId = m.id;
      return welcome(room, m);
    },

    async 'POST /api/look'(req, body) {
      limit('look', req.who, 40);
      const room = findRoom(req, body.room);
      return room ? { exists: true, password: !!room.password, full: room.members.size >= rooms.maxMembers } : { exists: false };
    },

    async 'POST /api/join'(req, body) {
      limit('join', req.who, 30);
      const name = cleanName(body.name);
      if (!name) throw new RoomError('name_missing');
      const room = findRoom(req, body.room);
      if (!room) throw new RoomError('room_not_found', 404);
      if (room.password) {
        // Per person and for the whole room: changing networks does not give endless tries.
        if (!limiter.allows('password', `${room.code}|${req.who}`, 8) || !limiter.allows('password-room', room.code, 60)) throw new RoomError('slow_down', 429);
        if (!(await checkPassword(String(body.password ?? '').slice(0, MAX_PASSWORD), room.password))) {
          limiter.take('password', `${room.code}|${req.who}`, 8);
          limiter.take('password-room', room.code, 60);
          throw new RoomError(body.password ? 'wrong_password' : 'password_needed', 403);
        }
        // Checking the password takes a moment: the room may have ended meanwhile.
        if (rooms.get(room.code) !== room) throw new RoomError('room_not_found', 404);
      }
      return welcome(room, rooms.enter(room, { name, client: clientOf(req, body) }));
    },

    async 'POST /api/sync'(req, body) {
      limit('network', req.who, 3000);
      const { room, member } = seat(body.token);
      limit('member', member.id, 900);
      rooms.touch(room, member);
      if (body.state) rooms.setState(room, member, body.state);
      if (Array.isArray(body.send)) for (const msg of body.send.slice(0, 60)) rooms.send(room, member, msg);

      const known = body.boot === boot;
      const messages = rooms.collect(member, known ? body.ack : null);
      const out = { boot, messages, rev: room.rev };
      if (!known || body.rev !== room.rev) out.members = rooms.list(room);
      // The new token carries what changed (name, colour) and renews the deadline.
      if (!known) {
        out.token = token(room, member);
        out.short = room.short;
        out.age = rooms.age(room);
      }
      return out;
    },

    async 'POST /api/leave'(req, body) {
      const t = tokens.open(body.token);
      const room = t && rooms.get(t.r);
      if (room) rooms.leave(room, t.m);
      return { ok: true };
    },

    async 'POST /api/remove'(req, body) {
      limit('remove', req.who, 60);
      const { room, member } = seat(body.token);
      rooms.remove(room, member, body.id);
      return { ok: true };
    },

    /** Only for the owner of the server: two numbers, without names, rooms or addresses. */
    async 'POST /api/usage'(req, body) {
      if (!/^[0-9a-f]{64}$/.test(config.usageKey ?? '')) throw new RoomError('not_found', 404);
      limit('usage', req.who, 30);
      const given = createHash('sha256').update(String(body.key ?? '').slice(0, 200)).digest();
      if (!timingSafeEqual(given, Buffer.from(config.usageKey, 'hex'))) {
        limit('usage-wrong', req.who, 5);
        throw new RoomError('wrong_key', 403);
      }
      return rooms.count();
    },

    async 'GET /api/health'() {
      return { ok: true, boot, up: Math.round((now() - startedAt) / 1000) };
    },
  };

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const path = url.pathname;
    if (path.startsWith('/api/')) return handleApi(req, res, path);
    if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405).end();
    // The room and the home are the same page: its JavaScript reads the address.
    const page = path === '/' || /^\/s\/[^/]*$/.test(path);
    const file = files.get(page ? '/index.html' : path === '/admin' || path === '/painel' ? '/admin.html' : path); // english-ok
    if (!file) return void res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found');
    sendStatic(req, res, file);
  }

  async function handleApi(req, res, path) {
    const origin = req.headers.origin;
    const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', vary: 'origin' };
    if (origin === APP_ORIGIN) headers['access-control-allow-origin'] = APP_ORIGIN;
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { ...headers, 'access-control-allow-methods': 'POST, GET', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' }).end();
      return;
    }
    let status = 200;
    let out;
    try {
      const fn = api[`${req.method} ${path}`];
      if (!fn) throw new RoomError('not_found', 404);
      req.who = remoteOf(req);
      out = await fn(req, req.method === 'POST' ? await readJson(req) : {});
    } catch (e) {
      if (!(e instanceof RoomError)) console.error('internal error:', e);
      status = e instanceof RoomError ? e.status : 500;
      const code = e instanceof RoomError ? e.code : 'internal';
      out = { code, error: LEGACY[code] ?? code };
    }
    if (res.destroyed) return;
    res.writeHead(status, headers).end(JSON.stringify(out));
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((e) => {
      console.error('internal error:', e);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  rooms.onWake = attachWake(server, (raw) => {
    const t = tokens.open(raw);
    return t && rooms.get(t.r)?.members.has(t.m) ? t.m : null;
  }, { onGone: (id) => rooms.hungUp(id) });
  // A little above what proxies usually use, so a connection in use is not cut.
  server.keepAliveTimeout = 65_000;
  const timer = setInterval(() => {
    rooms.sweep();
    limiter.sweep();
  }, 3000);
  timer.unref();
  server.on('close', () => clearInterval(timer));
  return { server, rooms, boot };
}

/** An ordinary page always sends its origin, and cannot pretend to be the app. */
function clientOf(req, body) {
  const origin = req.headers.origin ?? '';
  return body.client === 'app' && (origin === '' || origin === APP_ORIGIN) ? 'app' : 'web';
}

/** Where the request comes from, only to count tries. Behind a proxy, the proxy says it. */
function remoteOf(req) {
  const direct = req.socket.remoteAddress ?? '';
  const viaProxy = direct === '' || /^(::1$|::ffff:127\.|127\.|10\.|::ffff:10\.|192\.168\.|::ffff:192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(direct);
  const forwarded = viaProxy ? (req.headers['x-forwarded-for'] ?? '').split(',').at(-1).trim() : '';
  return forwarded || direct || '?';
}

async function readJson(req) {
  let size = 0;
  const parts = [];
  for await (const p of req) {
    size += p.length;
    if (size > MAX_BODY) throw new RoomError('too_large', 413);
    parts.push(p);
  }
  try {
    const v = JSON.parse(Buffer.concat(parts).toString('utf8'));
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  } catch {
    // Falls into the error below.
  }
  throw new RoomError('bad_request');
}
