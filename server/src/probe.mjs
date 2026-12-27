// Probe of the host: measures what the real server allows (docs/testing.md).
// It only exists when GHOSTSEAT_SONDA has a key, and only answers to whoever knows it.
import { createHash, randomBytes } from 'node:crypto';

const born = Date.now();
const id = randomBytes(4).toString('hex');
let hits = 0;

export function attach(server, key) {
  const prefix = `/_sonda/${key}/`;
  const [app] = server.listeners('request');
  server.removeAllListeners('request');
  server.on('request', (req, res) => (req.url.startsWith(prefix) ? answer(req, res) : app(req, res)));

  function answer(req, res) {
    hits++;
    const url = new URL(req.url, 'http://x');
    const what = url.pathname.slice(prefix.length);
    const ms = Math.min(180_000, Number(url.searchParams.get('ms')) || 0);
    const json = (v) => res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(v));
    if (what === 'info') {
      const forwarded = Object.keys(req.headers).filter((h) => /forward|real-ip|connecting|cdn|via|proto/i.test(h));
      return json({
        id, pid: process.pid, up: Math.round((Date.now() - born) / 1000), hits, node: process.version,
        rssMb: Math.round(process.memoryUsage().rss / 1e6), http: req.httpVersion,
        proxyHeaders: forwarded, forwardedCount: (req.headers['x-forwarded-for'] ?? '').split(',').filter(Boolean).length,
        // Digests, not addresses: they only say if two fields are equal.
        remote: print(req.socket.remoteAddress), chain: (req.headers['x-forwarded-for'] ?? '').split(',').map((s) => print(s.trim())),
        port: /^\d+$/.test(process.env.PORT ?? '') ? 'número' : process.env.PORT ? 'socket' : 'nenhuma',
      });
    }
    if (what === 'hold') return void setTimeout(() => json({ id, held: ms }), ms);
    if (what === 'stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
      const t0 = Date.now();
      const tick = setInterval(() => {
        res.write(`data: ${Date.now() - t0}\n\n`);
        if (Date.now() - t0 > ms) res.end();
      }, 1000);
      return void res.on('close', () => clearInterval(tick));
    }
    res.writeHead(404).end();
  }

  // A minimal WebSocket: accepts, returns what it gets and sends a signal every 5 seconds.
  server.on('upgrade', (req, socket) => {
    if (req.url !== `${prefix}ws`) return socket.destroy();
    const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const text = (s) => socket.write(Buffer.concat([Buffer.from([0x81, s.length]), Buffer.from(s)]));
    const tick = setInterval(() => text(`${id} ${Date.now()}`), 5000);
    socket.on('data', (b) => {
      if ((b[0] & 15) === 8) return socket.end(Buffer.from([0x88, 0]));
      const len = b[1] & 127;
      if ((b[0] & 15) !== 1 || len > 120 || b.length < 6 + len) return;
      const mask = b.subarray(2, 6);
      text(Buffer.from(b.subarray(6, 6 + len).map((x, i) => x ^ mask[i % 4])).toString());
    });
    socket.on('error', () => {});
    socket.on('close', () => clearInterval(tick));
  });
}

const print = (v) => createHash('sha256').update(`${id}${v}`).digest('hex').slice(0, 6);
