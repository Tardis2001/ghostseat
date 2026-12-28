// The picture on a home connection: an upload with a limit and a router with a small queue. The engine simulates it on
// what it sends, and a real browser says how often the picture froze. Lost packets have to be sent again: without that,
// losing 1 in 200 left the video at 7 frames per second.
// Usage: node tests/slow-network.mjs [--all, to measure every quality and network]
import assert from 'node:assert/strict';
import { createRoom, joinRoom, openApp, openBrowser, playing, run, Server, share, step } from './support.mjs';

const ALL = process.argv.includes('--all');
// The short test is light: some test machines encode with a busy CPU, and that freezes the picture too.
const SECONDS = ALL ? 20 : 12;
const NETS = !ALL ? { 'some loss': 'kbps=30000 queue=200 delay=15 loss=1' } : { // The upload is enough for the quality in all of them.
  'ample, small queue': 'kbps=30000 queue=48 delay=10',
  'tight, small queue': 'kbps=12000 queue=48 delay=15',
  'some loss': 'kbps=30000 queue=200 delay=15 loss=0.5',
};

const inbound = (page) => page.evaluate(async () => {
  for (const pc of globalThis.pcs ?? []) {
    const v = [...(await pc.getStats()).values()].find((s) => s.type === 'inbound-rtp' && s.kind === 'video' && s.framesDecoded);
    if (v) return { freezes: v.freezeCount, frozen: v.totalFreezesDuration, frames: v.framesDecoded, lost: v.packetsLost, nack: v.nackCount, pli: v.pliCount, keys: v.keyFramesDecoded, bytes: v.bytesReceived, h: v.frameHeight, jb: v.jitterBufferDelay / v.jitterBufferEmittedCount, dropped: v.framesDropped };
  }
  return null;
});

const server = await new Server(7881).start();
await run(async () => {
  for (const quality of (ALL ? ['480p30', '720p30', '720p60', '1080p30', '1080p60'] : ['480p30'])) for (const [name, net] of Object.entries(NETS)) {
    const ana = await openApp(`ana-${quality}-${name}`, { server: server.url, env: { GHOSTSEAT_TEST_NET: net, GHOSTSEAT_TEST_IMAGE: 'snow' } });
    const link = await createRoom(ana, 'Ana');
    const bia = await openBrowser('bia');
    await bia.addInitScript(() => {
      globalThis.pcs = [];
      const Real = RTCPeerConnection;
      globalThis.RTCPeerConnection = class extends Real { constructor(...a) { super(...a); globalThis.pcs.push(this); } };
    });
    await joinRoom(bia, 'Bia', link);
    await share(ana, { quality });
    await playing(bia);
    await bia.waitForTimeout(3000);
    const a = await inbound(bia);
    await bia.waitForTimeout(SECONDS * 1000);
    const b = await inbound(bia);
    const d = Object.fromEntries(Object.keys(b).map((k) => [k, +(b[k] - a[k]).toFixed(2)]));
    console.log(quality, name, JSON.stringify({ ...d, h: b.h, jbMs: Math.round(b.jb * 1000), jb: undefined, mbps: +((d.bytes * 8) / SECONDS / 1e6).toFixed(1), bytes: undefined, fps: Math.round(d.frames / SECONDS) }));
    assert.ok(d.frozen < SECONDS / 6, `the picture froze for ${d.frozen} s`);
    if (!ALL) assert.ok(d.nack > 0, 'nothing was lost: the test proved nothing');
    await bia.close();
    await ana.close();
  }
  step('lost packets are sent again, and the picture does not freeze');
}, server);
process.exit();
