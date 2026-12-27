// The room sounds. They are made on the spot, with oscillators: there are no files, and none comes from another
// program. Going up is someone arriving or something starting, going down is the opposite. The sound of this app never
// goes into the stream (engine/internal/audio/rules.go).
import { store } from './dom.mjs';

/** Each note: frequency in Hz, when it starts and how long it lasts, in seconds. */
const TUNES = {
  joined: [[392, 0, 0.12], [587.3, 0.09, 0.22]],
  left: [[523.3, 0, 0.12], [349.2, 0.09, 0.24]],
  shared: [[440, 0, 0.1], [554.4, 0.07, 0.1], [830.6, 0.14, 0.26]],
  stopped: [[740, 0, 0.1], [493.9, 0.08, 0.24]],
  camera: [[659.3, 0, 0.07], [987.8, 0.06, 0.13]],
  cameraOff: [[880, 0, 0.07], [587.3, 0.06, 0.13]],
};
const LOUD = 0.09;
/** Many people joining at once does not become a siren. */
const APART_MS = 250;

let ctx = null;
let last = { name: '', at: 0 };

export const soundsOn = () => store.get('sounds') ?? true;
export const setSounds = (on) => store.set('sounds', on);

export function play(name) {
  const now = performance.now();
  if (!soundsOn() || !TUNES[name] || (last.name === name && now - last.at < APART_MS)) return;
  last = { name, at: now };
  try {
    ctx ??= new AudioContext();
    // Without a click first, the browser holds the sound. Playing late would be worse than not playing.
    if (ctx.state === 'suspended') return void ctx.resume();
    const start = ctx.currentTime + 0.01;
    for (const [hz, at, long] of TUNES[name]) {
      const tone = new OscillatorNode(ctx, { type: 'sine', frequency: hz });
      // One octave above, very quiet, takes away the whistle.
      const shine = new OscillatorNode(ctx, { type: 'triangle', frequency: hz * 2 });
      const soft = new GainNode(ctx, { gain: 0.18 });
      const out = new GainNode(ctx, { gain: 0 });
      out.gain.setValueAtTime(0, start + at);
      out.gain.linearRampToValueAtTime(LOUD, start + at + 0.012);
      out.gain.exponentialRampToValueAtTime(0.0005, start + at + long);
      tone.connect(out);
      shine.connect(soft).connect(out);
      out.connect(ctx.destination);
      for (const o of [tone, shine]) {
        o.start(start + at);
        o.stop(start + at + long + 0.02);
      }
    }
  } catch {
    // No sound output on this device.
  }
}

/** What changed in the room between two lists of people, as sounds. */
export function changes(before, after, me) {
  const was = new Map(before.map((m) => [m.id, m]));
  const is = new Map(after.map((m) => [m.id, m]));
  const out = [];
  for (const m of after) {
    if (m.id === me) continue;
    const old = was.get(m.id);
    if (!old) out.push('joined');
    else {
      if (!old.screen !== !m.screen) out.push(m.screen ? 'shared' : 'stopped');
      if (!old.camera !== !m.camera) out.push(m.camera ? 'camera' : 'cameraOff');
    }
  }
  if (before.some((m) => m.id !== me && !is.has(m.id))) out.push('left');
  return [...new Set(out)];
}
