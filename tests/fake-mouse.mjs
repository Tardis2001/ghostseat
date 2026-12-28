// A mouse for the KDE with no screen: talks Wayland straight to KWin (org_kde_kwin_fake_input). Only for tests, and
// only in the session they start: the real one does not accept it.
import { connect } from 'node:net';
import { join } from 'node:path';

const LEFT = 0x110;

export async function fakeMouse() {
  const socket = connect(join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY));
  await new Promise((ok, no) => socket.once('connect', ok).once('error', no));
  const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; };
  const fixed = (v) => { const b = Buffer.alloc(4); b.writeInt32LE(Math.round(v * 256)); return b; };
  const text = (s) => { const raw = Buffer.from(`${s}\0`); return Buffer.concat([u32(raw.length), raw, Buffer.alloc((4 - (raw.length % 4)) % 4)]); };
  const send = (id, op, ...args) => {
    const body = Buffer.concat(args);
    socket.write(Buffer.concat([u32(id), u32(((body.length + 8) << 16) | op), body]));
  };
  const [REGISTRY, FAKE] = [2, 3];
  const found = new Promise((ok, no) => {
    let rest = Buffer.alloc(0);
    socket.on('data', (d) => {
      rest = Buffer.concat([rest, d]);
      while (rest.length >= 8) {
        const size = rest.readUInt32LE(4) >>> 16;
        if (rest.length < size) return;
        const [id, op] = [rest.readUInt32LE(0), rest.readUInt32LE(4) & 0xffff];
        if (id === 1 && op === 0) no(new Error(`Wayland: ${rest.subarray(20, size)}`));
        if (id === REGISTRY && op === 0) {
          const n = rest.readUInt32LE(12);
          if (rest.toString('utf8', 16, 15 + n) === 'org_kde_kwin_fake_input') ok(rest.readUInt32LE(8));
        }
        rest = rest.subarray(size);
      }
    });
    setTimeout(() => no(new Error('KWin does not offer the fake input')), 3000).unref();
  });
  send(1, 1, u32(REGISTRY));
  send(REGISTRY, 0, u32(await found), text('org_kde_kwin_fake_input'), u32(4), u32(FAKE));
  send(FAKE, 0, text('ghostseat'), text('test'));
  return {
    move: (x, y) => send(FAKE, 9, fixed(x), fixed(y)),
    down: () => send(FAKE, 2, u32(LEFT), u32(1)),
    up: () => send(FAKE, 2, u32(LEFT), u32(0)),
    close: () => socket.end(),
  };
}
