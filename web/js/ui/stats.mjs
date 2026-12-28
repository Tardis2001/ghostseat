// Statistics on top of each stream, for whoever turns them on in the settings: what arrives, for a viewer, and what
// goes out to each person, for whoever streams. No addresses.
import { fill, h, store } from './dom.mjs';

const changed = new EventTarget();
export const statsOn = () => store.get('stats') === true;
export function setStats(on) {
  store.set('stats', on);
  changed.dispatchEvent(new Event('change'));
}

const number = (n, digits = 1) => n.toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const mbps = (kbps) => `${number((kbps ?? 0) / 1000)} Mbps`;
const percent = (part) => `${number((part ?? 0) * 100)}%`;
const route = (p) => (!p ? '–' : `${p.lan ? 'Rede local' : 'Internet'}, ${p.ipv6 ? 'IPv6' : 'IPv4'}`);

/** The box, and `show(rows)` that fills it: each row is [name, value]. Off, it costs nothing. */
export function statsBox() {
  const el = h('dl.stats', { hidden: true });
  let last = [];
  const paint = () => {
    el.hidden = !statsOn() || !last.length;
    if (!el.hidden) fill(el, last, () => last.flatMap(([name, value]) => (value === undefined ? [h('dt.who', {}, name)] : [h('dt', {}, name), h('dd', {}, value)])));
  };
  const onChange = () => (el.isConnected ? paint() : changed.removeEventListener('change', onChange));
  changed.addEventListener('change', onChange);
  return { el, show: (rows) => ((last = rows), paint()) };
}

/** What a viewer gets. `now` comes from StreamTile.measure. */
export const received = (n) => [
  ['Vídeo', `${n.size.replace('x', ' × ')}, ${n.fps} FPS`],
  ['Codec', n.codec],
  ['Recebendo', `${n.mbps.replace('.', ',')} Mbps`],
  ['Latência da rede', n.rtt == null ? '–' : `${n.rtt} ms`],
  ['Buffer', `${n.buffer} ms`],
  ['Pacotes perdidos', percent(n.loss)],
  ['Quadros descartados', String(n.dropped)],
  ['Travamentos', `${n.freezes} (${number(n.frozen)} s)`],
  ['Conexão', route(n.path)],
];

/** What the streamer sends, in total and to each viewer. */
export function sent({ info, fps, kbps, usage, viewers }, nameOf) {
  if (!info) return [];
  const all = [...viewers.entries()];
  const total = all.reduce((n, [, v]) => n + (v.sentKbps ?? 0), 0);
  return [
    ['Vídeo', `${info.w} × ${info.h}, ${fps > 0 ? Math.round(fps) : info.fps} FPS`],
    ['Codificador', `${info.encoder} (${info.hardware ? 'GPU' : 'CPU'})`],
    ['Taxa de bits', `${mbps(kbps)} de ${mbps(info.kbps)}`],
    ['Enviando no total', mbps(total)],
    ...(usage ? [['Uso da captura', `${number(usage.cpu ?? 0, 0)}% de CPU`]] : []),
    ...all.flatMap(([id, v]) => [
      [nameOf(id)],
      ['Enviando', `${mbps(v.sentKbps)}, ${v.light ? 'versão leve' : v.thin ? 'mesma imagem, taxa menor' : 'taxa completa'}`],
      ...(!v.light && !v.thin ? [] : v.small ? [['Motivo', 'vídeo pequeno na tela de quem assiste']] : v.why ? [['Motivo', v.why === 'loss' ? 'a conexão perdeu pacotes' : 'a conexão atrasou']] : []),
      ['Velocidade estimada', mbps(v.estimateKbps)],
      ['Latência e perda', `${v.rttMs ?? '–'} ms, ${percent(v.loss)}`],
      ['Conexão', route(v.path)],
    ]),
  ];
}
