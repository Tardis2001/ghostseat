// As salas, só na memória. Lógica pura: o relógio e o sorteio entram por fora, para testar.
import { randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);

// Sem letras e números que se confundem (0/o, 1/l/i). 31^12 é cerca de 59 bits.
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const CODE_RE = /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/;

// O código curto é para ditar: 6 letras e números. Sem vogais, para nunca formar uma palavra. São 480 milhões
// de combinações, e quem erra muito é barrado (app.mjs).
const SHORT_ALPHABET = 'bcdfghjkmnpqrstvwxyz23456789';
const SHORT_RE = new RegExp(`^[${SHORT_ALPHABET}]{6}$`);

export const COLORS = 8;
const MAX_NAME = 24;
const MAX_MAILBOX = 400;
const MAX_MAILBOX_BYTES = 512 * 1024;
const MAX_DATA_BYTES = 64 * 1024;

/** Tipos de recado que uma pessoa manda para outra. `screen` só sai de quem usa o aplicativo. */
const MESSAGE_TYPES = new Set(['watch', 'answer', 'candidates', 'unwatch', 'refuse']);
const MEDIA = new Set(['screen', 'camera']);

export class RoomError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

export function newRoomCode() {
  let s = '';
  for (let i = 0; i < 12; i++) s += (i && i % 4 === 0 ? '-' : '') + ALPHABET[randomInt(ALPHABET.length)];
  return s;
}

export const newShortCode = () => Array.from({ length: 6 }, () => SHORT_ALPHABET[randomInt(SHORT_ALPHABET.length)]).join('');

/** O código curto como a pessoa digitou: com espaço, traço ou maiúsculas. Null se não puder ser um. */
export function readShortCode(v) {
  const s = typeof v === 'string' && v.length < 20 ? v.toLowerCase().replace(/[\s.-]/g, '') : '';
  return SHORT_RE.test(s) ? s : null;
}

export const isRoomCode = (v) => typeof v === 'string' && CODE_RE.test(v);

export function cleanName(v) {
  if (typeof v !== 'string') return '';
  // Tira controles, marcas de direção e espaços repetidos: um nome não pode bagunçar a tela.
  const s = v.normalize('NFC').replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/g, ' ').trim();
  return [...s].slice(0, MAX_NAME).join('');
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, 32);
  return `${salt.toString('base64url')}.${key.toString('base64url')}`;
}

export async function checkPassword(password, stored) {
  const [salt, key] = stored.split('.').map((p) => Buffer.from(p, 'base64url'));
  const got = await scryptAsync(String(password ?? ''), salt, 32);
  return timingSafeEqual(got, key);
}

export class Rooms {
  #rooms = new Map();
  /** Do código curto para a sala. Ele só existe enquanto a sala existir. */
  #shorts = new Map();
  #now;
  /** Avisa que há novidade para alguém. */
  onWake = () => {};

  constructor({ now = Date.now, maxRooms = 40, maxMembers = 10, awayMs = 40_000, dropMs = 150_000, hungAwayMs = 6000, hungDropMs = 60_000 } = {}) {
    this.#now = now;
    this.maxRooms = maxRooms;
    this.maxMembers = maxMembers;
    this.awayMs = awayMs;
    this.dropMs = dropMs;
    // Com a campainha caída, a pessoa consulta a cada 2 segundos: um silêncio curto já diz que ela caiu.
    this.hungAwayMs = hungAwayMs;
    this.hungDropMs = hungDropMs;
  }

  get size() {
    return this.#rooms.size;
  }

  get(code) {
    return this.#rooms.get(code);
  }

  byShort(short) {
    return this.#shorts.get(short);
  }

  #drop(room) {
    this.#rooms.delete(room.code);
    this.#shorts.delete(room.short);
  }

  create({ code = newRoomCode(), short = null, password = null, ownerId = null, createdAt = this.#now() } = {}) {
    if (this.#rooms.size >= this.maxRooms) this.sweep();
    if (this.#rooms.size >= this.maxRooms) throw new RoomError('muitas_salas', 503);
    if (this.#rooms.has(code)) throw new RoomError('sala_existe', 409);
    // Uma sala que volta depois de um reinício fica com o mesmo código, a não ser que outra já o tenha.
    while (!short || this.#shorts.has(short)) short = newShortCode();
    const room = { code, short, password, ownerId, members: new Map(), removed: new Set(), rev: 1, createdAt: Math.min(createdAt, this.#now()) };
    this.#rooms.set(code, room);
    this.#shorts.set(short, room);
    return room;
  }

  /** Há quanto tempo a sala está aberta, em ms. Continua a conta depois de um reinício. */
  age(room) {
    return this.#now() - room.createdAt;
  }

  /** Põe alguém na sala. `id` só vem de um comprovante: é a mesma pessoa voltando. */
  enter(room, { id, name, client, order }) {
    if (id && room.removed.has(id)) throw new RoomError('removido', 403);
    const back = id && room.members.get(id);
    if (back) {
      this.touch(room, back);
      return back;
    }
    if (room.members.size >= this.maxMembers) throw new RoomError('sala_cheia', 409);
    const member = {
      id: id ?? randomBytes(9).toString('base64url'),
      base: name,
      n: this.#nameNumber(room, name, order?.n),
      color: this.#color(room, order?.color),
      client,
      screen: null,
      camera: false,
      seen: this.#now(),
      away: false,
      hung: false,
      seq: 0,
      box: [],
      boxBytes: 0,
      lastSent: 0,
    };
    room.members.set(member.id, member);
    this.#changed(room);
    return member;
  }

  /** O menor número livre: o segundo "Jonas" é "Jonas (2)". */
  #nameNumber(room, name, wanted) {
    const key = name.toLocaleLowerCase('pt-BR');
    const used = new Set();
    for (const m of room.members.values()) if (m.base.toLocaleLowerCase('pt-BR') === key) used.add(m.n);
    if (wanted && !used.has(wanted)) return wanted;
    let n = 1;
    while (used.has(n)) n++;
    return n;
  }

  /** A cor menos usada na sala, para ninguém se confundir. */
  #color(room, wanted) {
    const count = Array(COLORS).fill(0);
    for (const m of room.members.values()) count[m.color]++;
    if (Number.isInteger(wanted) && wanted >= 0 && wanted < COLORS && count[wanted] === 0) return wanted;
    const least = Math.min(...count);
    const free = count.flatMap((c, i) => (c === least ? [i] : []));
    return free[randomInt(free.length)];
  }

  /** A campainha da pessoa caiu. Se ela não consultar logo, é porque caiu também. */
  hungUp(id) {
    for (const room of this.#rooms.values()) {
      const m = room.members.get(id);
      if (m) return void (m.hung = true);
    }
  }

  /** Quantas salas e pessoas há agora, sem dizer quais. */
  count() {
    let people = 0;
    for (const room of this.#rooms.values()) for (const m of room.members.values()) if (!m.away) people++;
    return { rooms: this.#rooms.size, people };
  }

  touch(room, member) {
    member.seen = this.#now();
    member.hung = false;
    if (member.away) {
      member.away = false;
      this.#changed(room);
    }
  }

  /** O que a pessoa está transmitindo agora. */
  setState(room, member, state) {
    if (!state || typeof state !== 'object') return;
    let screen = null;
    if (state.screen) {
      if (member.client !== 'app') throw new RoomError('transmitir_so_no_aplicativo', 403);
      const { w, h, fps, audio, kind } = state.screen;
      const int = (v, max) => (Number.isInteger(v) && v > 0 && v <= max ? v : 0);
      screen = { w: int(w, 7680), h: int(h, 4320), fps: int(fps, 240), audio: audio === true, kind: kind === 'window' || kind === 'test' ? kind : 'screen' };
    }
    const camera = state.camera === true;
    if (JSON.stringify(screen) !== JSON.stringify(member.screen) || camera !== member.camera) {
      member.screen = screen;
      member.camera = camera;
      this.#changed(room);
    }
  }

  /** Entrega um recado de uma pessoa para outra da mesma sala. */
  send(room, from, msg) {
    if (!msg || typeof msg !== 'object' || !MESSAGE_TYPES.has(msg.type) || !MEDIA.has(msg.media)) throw new RoomError('recado_invalido');
    // O servidor também barra a transmissão de tela pelo navegador, não só o botão.
    if (msg.type === 'answer' && msg.media === 'screen' && from.client !== 'app') throw new RoomError('transmitir_so_no_aplicativo', 403);
    // `n` cresce a cada recado: um envio repetido, por queda da internet, não chega duas vezes.
    if (!Number.isInteger(msg.n) || msg.n <= from.lastSent) return false;
    const to = room.members.get(msg.to);
    from.lastSent = msg.n;
    if (!to || to === from) return false;
    const data = JSON.stringify(msg.data ?? null);
    if (data.length > MAX_DATA_BYTES) throw new RoomError('recado_grande', 413);
    if (to.box.length >= MAX_MAILBOX || to.boxBytes + data.length > MAX_MAILBOX_BYTES) return false;
    to.seq++;
    to.boxBytes += data.length;
    to.box.push({ seq: to.seq, size: data.length, msg: { from: from.id, type: msg.type, media: msg.media, call: String(msg.call ?? '').slice(0, 32), data: msg.data ?? null } });
    this.onWake(to.id);
    return true;
  }

  /** Recados que a pessoa ainda não confirmou. */
  collect(member, ack) {
    if (Number.isInteger(ack)) {
      while (member.box.length && member.box[0].seq <= ack) member.boxBytes -= member.box.shift().size;
    }
    return member.box.map((b) => ({ seq: b.seq, ...b.msg }));
  }

  leave(room, id) {
    if (!room.members.delete(id)) return;
    this.#changed(room);
    if (room.members.size === 0) this.#drop(room);
  }

  /** Quem criou a sala tira alguém dela. */
  remove(room, by, id) {
    if (room.ownerId !== by.id) throw new RoomError('so_quem_criou', 403);
    if (id === by.id || !room.members.has(id)) throw new RoomError('pessoa_nao_esta', 404);
    room.removed.add(id);
    this.leave(room, id);
    this.onWake(id);
  }

  list(room) {
    return [...room.members.values()].map((m) => ({
      id: m.id,
      name: m.n > 1 ? `${m.base} (${m.n})` : m.base,
      color: m.color,
      client: m.client,
      owner: m.id === room.ownerId,
      screen: m.screen,
      camera: m.camera,
      away: m.away,
    }));
  }

  #changed(room) {
    room.rev++;
    for (const id of room.members.keys()) this.onWake(id);
  }

  /** Marca quem sumiu e tira quem não voltou. A sala vazia some. */
  sweep() {
    const now = this.#now();
    for (const room of this.#rooms.values()) {
      for (const m of [...room.members.values()]) {
        const quiet = now - m.seen;
        if (quiet > (m.hung ? this.hungDropMs : this.dropMs)) this.leave(room, m.id);
        else if (quiet > (m.hung ? this.hungAwayMs : this.awayMs) && !m.away) {
          m.away = true;
          this.#changed(room);
        }
      }
      if (room.members.size === 0 && now - room.createdAt > this.dropMs) this.#drop(room);
    }
  }
}
