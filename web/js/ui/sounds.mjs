// Os sons da sala. São feitos na hora, com osciladores: não há arquivos, e nenhum vem de outro programa.
// Subir é alguém chegando ou algo começando; descer é o contrário. O som deste aplicativo nunca entra na
// transmissão (motor/internal/audio/rules.go).
import { store } from './dom.mjs';

/** Cada nota: frequência em Hz, quando começa e quanto dura, em segundos. */
const TUNES = {
  entrou: [[392, 0, 0.12], [587.3, 0.09, 0.22]],
  saiu: [[523.3, 0, 0.12], [349.2, 0.09, 0.24]],
  transmitiu: [[440, 0, 0.1], [554.4, 0.07, 0.1], [830.6, 0.14, 0.26]],
  parou: [[740, 0, 0.1], [493.9, 0.08, 0.24]],
  camera: [[659.3, 0, 0.07], [987.8, 0.06, 0.13]],
  semCamera: [[880, 0, 0.07], [587.3, 0.06, 0.13]],
};
const LOUD = 0.09;
/** Muita gente entrando junto não vira uma sirene. */
const APART_MS = 250;

let ctx = null;
let last = { name: '', at: 0 };

export const soundsOn = () => store.get('sons') ?? true;
export const setSounds = (on) => store.set('sons', on);

export function play(name) {
  const now = performance.now();
  if (!soundsOn() || !TUNES[name] || (last.name === name && now - last.at < APART_MS)) return;
  last = { name, at: now };
  try {
    ctx ??= new AudioContext();
    // Sem um clique antes, o navegador segura o som. Tocar atrasado seria pior do que não tocar.
    if (ctx.state === 'suspended') return void ctx.resume();
    const start = ctx.currentTime + 0.01;
    for (const [hz, at, long] of TUNES[name]) {
      const tone = new OscillatorNode(ctx, { type: 'sine', frequency: hz });
      // Uma oitava acima, bem baixa, tira o ar de apito.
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
    // Sem saída de som neste aparelho.
  }
}

/** O que mudou na sala entre duas listas de pessoas, na forma de sons. */
export function changes(before, after, me) {
  const was = new Map(before.map((m) => [m.id, m]));
  const is = new Map(after.map((m) => [m.id, m]));
  const out = [];
  for (const m of after) {
    if (m.id === me) continue;
    const old = was.get(m.id);
    if (!old) out.push('entrou');
    else {
      if (!old.screen !== !m.screen) out.push(m.screen ? 'transmitiu' : 'parou');
      if (!old.camera !== !m.camera) out.push(m.camera ? 'camera' : 'semCamera');
    }
  }
  if (before.some((m) => m.id !== me && !is.has(m.id))) out.push('saiu');
  return [...new Set(out)];
}
