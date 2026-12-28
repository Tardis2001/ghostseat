// Do sound and picture arrive together? A flash at a known time goes through the video, and a beep at a known time goes
// through the real sound capture (PipeWire). It measures how long each one takes to reach the viewer.
// Only on Linux, and silent: the beep plays on a fake output. Usage: node tests/av-sync.mjs [seconds]
import './tmp.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoom, joinRoom, openApp, openBrowser, playing, run, Server, share, step } from './support.mjs';

const LONG = Number(process.argv[2] ?? 20) * 1000;
const EVERY = 2000;
const kids = [];
const start = (cmd, args) => {
  const c = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'] });
  kids.push(c);
  return c;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const mid = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
/** Delay between two lists of times: for each arrival, the closest departure before it. */
const delays = (sent, got) => got.map((t) => t - Math.max(...sent.filter((s) => s <= t + 5))).filter((d) => d < EVERY);

/** Times when the sound starts, in raw 48 kHz, 16-bit, two-channel sound. */
function onsets(stream, out) {
  let quiet = 0;
  stream.on('data', (b) => {
    const now = Date.now();
    const total = b.length / 4;
    for (let i = 0; i + 3 < b.length; i += 4) {
      if (Math.abs(b.readInt16LE(i)) < 800) quiet++;
      else {
        if (quiet > 24_000) out.push(now - ((total - i / 4) / 48) );
        quiet = 0;
      }
    }
  });
}

/** A 100 ms beep every two seconds. */
function beeps(path, seconds) {
  const pcm = Buffer.alloc(seconds * 48_000 * 4);
  for (let s = 0; s < seconds; s += EVERY / 1000) for (let i = 0; i < 4800; i++) for (const ch of [0, 2]) pcm.writeInt16LE(Math.round(9000 * Math.sin((2 * Math.PI * 1000 * i) / 48_000)), (s * 48_000 + i) * 4 + ch);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); head.writeUInt16LE(2, 22); head.writeUInt32LE(48_000, 24); head.writeUInt32LE(192_000, 28); head.writeUInt16LE(4, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(pcm.length, 40);
  writeFileSync(path, Buffer.concat([head, pcm]));
}

const arrivals = (page, ms) => page.evaluate(async (ms) => {
  const v = document.querySelector('.tile.stream video');
  const g = new OffscreenCanvas(8, 8).getContext('2d', { willReadFrequently: true });
  const flashes = [];
  const sounds = [];
  let last = null;
  let on = true;
  const each = () => {
    const now = performance.timeOrigin + performance.now();
    g.drawImage(v, 0, 0, 8, 8);
    const white = g.getImageData(0, 0, 1, 1).data[0] > 128;
    if (last === false && white) flashes.push(now);
    last = white;
    if (on) v.requestVideoFrameCallback(each);
  };
  v.requestVideoFrameCallback(each);
  const ctx = new AudioContext({ latencyHint: 'interactive' });
  await ctx.resume();
  const an = ctx.createAnalyser();
  an.fftSize = 512;
  ctx.createMediaStreamSource(new MediaStream(v.srcObject.getAudioTracks())).connect(an);
  const buf = new Float32Array(512);
  let quietSince = 0;
  const end = performance.now() + ms;
  while (performance.now() < end) {
    await new Promise((r) => setTimeout(r, 4));
    const now = performance.timeOrigin + performance.now();
    an.getFloatTimeDomainData(buf);
    const i = buf.findIndex((x) => Math.abs(x) > 0.03);
    if (i >= 0) {
      if (now - quietSince > 500 && quietSince) sounds.push(now - ((512 - i) / ctx.sampleRate) * 1000);
      quietSince = now;
    } else quietSince ||= now - 501;
  }
  on = false;
  await ctx.close();
  return { flashes, sounds };
}, ms);

const sink = `ghostseat-teste-${process.pid}`;
const mod = execFileSync('pactl', ['load-module', 'module-null-sink', `sink_name=${sink}`]).toString().trim();
const server = await new Server(7820).start();
try {
  await run(async () => {
    const wav = join(tmpdir(), `${sink}.wav`);
    beeps(wav, 120);
    const PATTERN = 'ball flip=true animation-mode=wall-time';
    // The time of the flash at the source, measured with the same picture.
    const lit = [];
    let was = null;
    start('gst-launch-1.0', ['-q', ...`videotestsrc is-live=true pattern=${PATTERN} ! video/x-raw,format=GRAY8,width=64,height=64,framerate=120/1 ! fdsink sync=false`.split(' ')]).stdout.on('data', (b) => {
      const white = b[b.length - 4096] > 128;
      if (was === false && white) lit.push(Date.now());
      was = white;
    });
    const ana = await openApp('ana', { server: server.url, env: { GHOSTSEAT_TEST_IMAGE: PATTERN } });
    const link = await createRoom(ana, 'Ana');
    const bia = await openBrowser('bia');
    await joinRoom(bia, 'Bia', link);
    start('pw-play', ['--target', sink, wav]);
    await share(ana);
    await playing(bia);
    // The time of the beep at the source, listening to the same program.
    const beep = [];
    const rec = start('pw-record', ['--target', 'pw-play', '--raw', '--rate', '48000', '--channels', '2', '--format', 's16', '--latency', '10ms', '-']);
    onsets(rec.stdout, beep);
    await wait(1500);
    const check = async (when) => {
      const got = await arrivals(bia, LONG);
      const image = mid(delays(lit, got.flashes));
      const list = delays(beep, got.sounds);
      const sound = mid(list);
      console.log(`  ${when}: picture ${Math.round(image)} ms, sound ${Math.round(sound)} ms (${got.flashes.length} flashes, ${list.length} beeps)`);
      assert.ok(Math.abs(sound - image) < 120, `${when}: sound and picture apart by ${Math.round(sound - image)} ms`);
    };
    await check('normal');
    // The computer stutters: the engine stops for an instant and comes back. The delay cannot stay.
    const engine = execFileSync('pgrep', ['-P', String(ana.pid), 'ghostseat-engin']).toString().trim().split('\n')[0];
    for (let i = 0; i < 3; i++) {
      process.kill(Number(engine), 'SIGSTOP');
      await wait(700);
      process.kill(Number(engine), 'SIGCONT');
      await wait(1500);
    }
    await wait(3000);
    await check('after a stutter');
    step('sound and picture arrive together');
  }, server);
} finally {
  for (const k of kids) k.kill();
  execFileSync('pactl', ['unload-module', mod]);
}
