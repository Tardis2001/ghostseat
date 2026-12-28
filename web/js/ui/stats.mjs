// Statistics on top of each stream, for whoever turns them on in the settings: what arrives, for a viewer, and what
// goes out to each person, for whoever streams. No addresses.
import { fill, h, store } from './dom.mjs';
import { locale, tr } from '../i18n.mjs';

const changed = new EventTarget();
export const statsOn = () => store.get('stats') === true;
export function setStats(on) {
  store.set('stats', on);
  changed.dispatchEvent(new Event('change'));
}

const number = (n, digits = 1) => n.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
const mbps = (kbps) => `${number((kbps ?? 0) / 1000)} Mbps`;
const percent = (part) => `${number((part ?? 0) * 100)}%`;
const route = (p) => (!p ? '–' : `${p.lan ? tr`Rede local` : 'Internet'}, ${p.ipv6 ? 'IPv6' : 'IPv4'}`);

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
  [tr`Vídeo`, `${n.size.replace('x', ' × ')}, ${n.fps} FPS`],
  ['Codec', n.codec],
  [tr`Recebendo`, `${n.mbps.replace('.', ',')} Mbps`],
  [tr`Latência da rede`, n.rtt == null ? '–' : `${n.rtt} ms`],
  ['Buffer', `${n.buffer} ms`],
  [tr`Pacotes perdidos`, percent(n.loss)],
  [tr`Quadros descartados`, String(n.dropped)],
  [tr`Travamentos`, `${n.freezes} (${number(n.frozen)} s)`],
  [tr`Conexão`, route(n.path)],
];

/** What the streamer sends, in total and to each viewer. */
export function sent({ info, fps, kbps, usage, viewers }, nameOf) {
  if (!info) return [];
  const all = [...viewers.entries()];
  const total = all.reduce((n, [, v]) => n + (v.sentKbps ?? 0), 0);
  return [
    [tr`Vídeo`, `${info.w} × ${info.h}, ${fps > 0 ? Math.round(fps) : info.fps} FPS`],
    [tr`Codificador`, `${info.encoder} (${info.hardware ? 'GPU' : 'CPU'})`],
    [tr`Taxa de bits`, tr`${mbps(kbps)} de ${mbps(info.kbps)}`],
    [tr`Enviando no total`, mbps(total)],
    ...(usage ? [[tr`Uso da captura`, tr`${number(usage.cpu ?? 0, 0)}% de CPU`]] : []),
    ...all.flatMap(([id, v]) => [
      [nameOf(id)],
      [tr`Enviando`, `${mbps(v.sentKbps)}, ${v.light ? tr`versão leve` : v.thin ? tr`mesma imagem, taxa menor` : tr`taxa completa`}`],
      ...(!v.light && !v.thin ? [] : v.small ? [[tr`Motivo`, tr`vídeo pequeno na tela de quem assiste`]] : v.why ? [[tr`Motivo`, v.why === 'loss' ? tr`a conexão perdeu pacotes` : tr`a conexão atrasou`]] : []),
      [tr`Velocidade estimada`, mbps(v.estimateKbps)],
      [tr`Latência e perda`, `${v.rttMs ?? '–'} ms, ${percent(v.loss)}`],
      [tr`Conexão`, route(v.path)],
    ]),
  ];
}
