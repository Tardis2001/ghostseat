// The bell: a WebSocket that only says "there is news". Everything else stays in the HTTP polls, so if the host does
// not let it open or cuts it, nothing is lost: the polls only become more
// frequent (web/js/session.mjs).
import { createHash } from 'node:crypto';

const PATH = '/api/wake';
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_MESSAGE = 4096;
const PING_MS = 25_000;
const HELLO_MS = 10_000;

const frame = (op, data = Buffer.alloc(0)) => Buffer.concat([Buffer.from([0x80 | op, data.length]), data]);
const NEWS = frame(1, Buffer.from('1'));
const PING = frame(9);
const BYE = frame(8);

/**
 * Reads the next frame of `buf`. Null: the rest has not arrived. Throws if it is not a small, whole and
 * masked frame, which is all a page of ours sends.
 */
export function readFrame(buf) {
  if (buf.length < 2) return null;
  const op = buf[0] & 15;
  if (!(buf[0] & 0x80) || buf[0] & 0x70 || !(buf[1] & 0x80)) throw new Error('unexpected frame');
  let len = buf[1] & 127;
  let at = 2;
  if (len === 127) throw new Error('message too large');
  if (len === 126) {
    if (buf.length < 4) return null;
    len = buf.readUInt16BE(2);
    at = 4;
  }
  if (len > MAX_MESSAGE) throw new Error('message too large');
  if (buf.length < at + 4 + len) return null;
  const mask = buf.subarray(at, at + 4);
  const data = Buffer.from(buf.subarray(at + 4, at + 4 + len));
  for (let i = 0; i < len; i++) data[i] ^= mask[i & 3];
  return { op, data, size: at + 4 + len };
}

/** `whois(token)` returns the person's identifier, or null. `onGone(id)`: their bell went down. */
export function attachWake(server, whois, { max = 500, onGone = () => {} } = {}) {
  const sockets = new Map();
  let open = 0;

  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    if (req.url !== PATH || !key || open >= max) return socket.destroy();
    open++;
    let id = null;
    let alive = true;
    let buf = Buffer.alloc(0);
    socket.setNoDelay(true);
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${createHash('sha1').update(key + GUID).digest('base64')}\r\n\r\n`,
    );
    const hello = setTimeout(() => socket.destroy(), HELLO_MS);
    const ping = setInterval(() => {
      if (!alive) return socket.destroy();
      alive = false;
      socket.write(PING);
    }, PING_MS);

    const take = ({ op, data }) => {
      if (op === 8) return socket.end(BYE);
      if (op === 10) return void (alive = true);
      if (op !== 1 || id) return;
      id = whois(data.toString('utf8'));
      if (!id) return socket.destroy();
      clearTimeout(hello);
      // A new tab of the same person takes over the bell.
      sockets.get(id)?.destroy();
      sockets.set(id, socket);
      socket.write(NEWS);
    };
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      try {
        for (let f; !socket.destroyed && (f = readFrame(buf)); ) {
          buf = buf.subarray(f.size);
          take(f);
        }
      } catch {
        socket.destroy();
      }
    });
    socket.on('error', () => {});
    socket.on('close', () => {
      open--;
      clearTimeout(hello);
      clearInterval(ping);
      if (sockets.get(id) !== socket) return;
      sockets.delete(id);
      onGone(id);
    });
  });

  server.on('close', () => {
    for (const s of sockets.values()) s.destroy();
  });
  return (id) => sockets.get(id)?.write(NEWS);
}
