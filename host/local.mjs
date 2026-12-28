// The signaling server running inside this program, on a port of this computer.
const NEXT_PORTS = 10;
const here = (address) => /^(?:::1|(?:::ffff:)?127\..*)$/.test(address ?? '');

export class Local {
  #create;
  #config;
  #app = null;
  #sockets = new Set();
  port = 0;
  /** The port the person chose was in use by something else. */
  moved = false;
  #outside = false;

  /** `create` is createApp (server/src/app.mjs), and `config(port)` what it needs. */
  constructor({ create, config }) {
    this.#create = create;
    this.#config = config;
  }

  /** Do other computers reach the port? Only for a proxy on another machine: the tunnel comes from this one. */
  set outside(on) {
    this.#outside = on;
    if (!on) for (const s of this.#sockets) if (!here(s.remoteAddress)) s.destroy();
  }

  get boot() {
    return this.#app?.boot ?? '';
  }

  count() {
    return this.#app?.rooms.count() ?? { rooms: 0, people: 0 };
  }

  /** A session of the panel for whoever sits at this computer: here, no password is needed. */
  session() {
    return this.#app.admin.local();
  }

  /** Opens on `port`, or on the first free one after it. Opening again keeps rooms and groups. */
  async start(port) {
    await this.stop();
    for (let p = port; ; p++) {
      const app = this.#create(this.#config(p));
      try {
        await new Promise((resolve, reject) => app.server.once('error', reject).listen(p, resolve));
      } catch (e) {
        app.server.emit('close'); // Lets go of its clock.
        if (!['EADDRINUSE', 'EACCES'].includes(e.code) || p - port >= NEXT_PORTS || p >= 65535) throw e;
        continue;
      }
      app.server.on('connection', (s) => {
        if (!this.#outside && !here(s.remoteAddress)) return s.destroy();
        this.#sockets.add(s);
        s.once('close', () => this.#sockets.delete(s));
      });
      this.#app = app;
      this.port = p;
      this.moved = p !== port;
      return;
    }
  }

  async stop() {
    const app = this.#app;
    if (!app) return;
    this.#app = null;
    await new Promise((resolve) => {
      app.server.close(resolve);
      for (const s of this.#sockets) s.destroy();
    });
  }
}

/** Does this address reach the server with this `boot`, from the internet and back? */
export async function reach(address, boot, { timeout = 10_000 } = {}) {
  try {
    const r = await fetch(`${address}/api/health`, { signal: AbortSignal.timeout(timeout), cache: 'no-store', redirect: 'error' });
    const about = await r.json();
    return about.boot === boot ? 'ok' : 'other';
  } catch (e) {
    const code = String(e.cause?.code ?? e.name);
    if (/ENOTFOUND|EAI_AGAIN/.test(code)) return 'dns';
    if (/CERT|SSL|TLS|ALTNAME|SELF_SIGNED/.test(code)) return 'certificate';
    return e instanceof SyntaxError ? 'other' : 'closed';
  }
}

/** https://my-server.example, without anything after it, or null. */
export function cleanAddress(v) {
  try {
    const url = new URL(/^[a-z]+:\/\//i.test(String(v).trim()) ? String(v).trim() : `https://${String(v).trim()}`);
    return url.protocol === 'https:' && url.hostname.includes('.') ? url.origin : null;
  } catch {
    return null;
  }
}
