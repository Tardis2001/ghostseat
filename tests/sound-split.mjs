// The sound of the screen goes along, and Discord never does. Neither does the app's own sound, or people who
// watch each other would hear an echo. Three programs play a different note each and the viewer listens.
// Linux only, in a private sound server. The name of this file cannot have the name of the other program in
// it: the engine looks at the whole family of a process. Usage: node tests/sound-split.mjs
import './tmp.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { privateSession } from './private-session.mjs';

privateSession(import.meta.url);
const { button, createRoom, joinRoom, openApp, openBrowser, playing, run, Server, share, step } = await import('./support.mjs');

/** Nobody plays `nobody`: a click from a busy computer shows on every note, and this one tells it from a real sound. */
const NOTES = { music: 1000, Discord: 1700, nobody: 2150, own: 2600 };
const dir = mkdtempSync(join(tmpdir(), 'ghostseat-sound-'));
const sink = `ghostseat-teste-${process.pid}`;
const mod = execFileSync('pactl', ['load-module', 'module-null-sink', `sink_name=${sink}`]).toString().trim();
const kids = [];

/** A program with its own name playing one note. */
function play(name) {
  const seconds = 120;
  const pcm = Buffer.alloc(seconds * 48_000 * 2);
  for (let i = 0; i < seconds * 48_000; i++) pcm.writeInt16LE(Math.round(6000 * Math.sin((2 * Math.PI * NOTES[name] * i) / 48_000)), i * 2);
  writeFileSync(join(dir, `${name}.raw`), pcm);
  copyFileSync(realpathSync(execFileSync('sh', ['-c', 'command -v pw-play']).toString().trim()), join(dir, name));
  kids.push(spawn(join(dir, name), ['-p', '--target', sink, '--raw', '--rate', '48000', '--channels', '1', '--format', 's16', join(dir, `${name}.raw`)], { stdio: 'inherit' }));
}

/** How loud each note arrives, from 0 to 255. */
const listen = (page, stream) => page.evaluate(async ([notes, sel]) => {
  const ctx = new AudioContext();
  await ctx.resume();
  const an = ctx.createAnalyser();
  an.fftSize = 8192;
  ctx.createMediaStreamSource(new MediaStream(document.querySelector(sel).srcObject.getAudioTracks())).connect(an);
  const bins = new Uint8Array(an.frequencyBinCount);
  const top = {};
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 100));
    an.getByteFrequencyData(bins);
    for (const [k, hz] of Object.entries(notes)) top[k] = Math.max(top[k] ?? 0, ...bins.slice(Math.round((hz * an.fftSize) / ctx.sampleRate) - 2, Math.round((hz * an.fftSize) / ctx.sampleRate) + 3));
  }
  await ctx.close();
  return top;
}, [NOTES, stream]);

const server = await new Server(7828).start();
try {
  await run(async () => {
    play('music');
    play('Discord');
    const ana = await openApp('ana', { server: server.url, loud: true, env: { PULSE_SINK: sink } });
    const link = await createRoom(ana, 'Ana');
    const bia = await openBrowser('bia');
    await joinRoom(bia, 'Bia', link);
    const sounds = ana.evaluate(() => new Promise((r) => window.ghostseat.engine.listen((m) => m.ev === 'sound' && m.sound.in.length && m.sound.out.length > 1 && r(m.sound))));
    // The app itself plays a note, like it does when watching someone.
    await ana.evaluate((hz) => {
      const ctx = new AudioContext();
      const o = ctx.createOscillator();
      o.frequency.value = hz;
      o.connect(ctx.destination);
      o.start();
      window.note = ctx.resume();
    }, NOTES.own);
    await share(ana);
    await playing(bia);
    const list = await Promise.race([sounds, ana.waitForTimeout(8000)]);
    console.log('  ', JSON.stringify(list));
    const got = await listen(bia, '.tile.stream video');
    console.log('  ', JSON.stringify(got));
    assert.ok(got.music > 120, 'the music did not arrive');
    // All the programs play equally loud: one that got in, even for an instant, would arrive as loud as the music.
    const silent = (level) => level < 60 || (level < 130 && level < got.nobody + 30);
    assert.ok(silent(got.Discord), 'Discord arrived');
    assert.ok(silent(got.own), "the app's own sound arrived");
    assert.ok(list?.out.some((a) => a.reason === 'discord') && list.out.some((a) => a.reason === 'ghostseat'));
    assert.equal(await button(ana, 'Parar transmissão').isVisible(), true);
    step('the music goes along, and neither Discord nor the app does');
  }, server);
} finally {
  for (const k of kids) k.kill();
  execFileSync('pactl', ['unload-module', mod]);
  rmSync(dir, { recursive: true, force: true });
}
