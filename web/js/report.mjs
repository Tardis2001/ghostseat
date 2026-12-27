// Resultado do teste de conexão, para a pessoa colar na conversa. Diz o tipo de rede e os
// tempos. Não leva endereços, nomes nem o link da sala.

const NAT = {
  aberta: 'aberta',
  fixa: 'comum (conecta com quase todo mundo)',
  variavel: 'restrita (CGNAT, 4G, VPN ou empresa)',
  bloqueada: 'bloqueia conexões diretas',
  incerta: 'não deu para saber',
};

/** No navegador: pergunta a dois servidores e compara as portas que eles viram. */
async function browserNat(ice) {
  const pc = new RTCPeerConnection({ iceServers: ice });
  const v4 = new Set();
  let ipv6 = false;
  pc.createDataChannel('x');
  const done = new Promise((r) => {
    setTimeout(r, 4000);
    pc.onicecandidate = ({ candidate: c }) => {
      if (!c) return r();
      if (c.type !== 'srflx' || c.protocol !== 'udp') return;
      if (c.address.includes(':')) ipv6 = true;
      else v4.add(`${c.address}:${c.port}`);
    };
  });
  await pc.setLocalDescription(await pc.createOffer());
  await done;
  // Em IPv6 não há tradução: o endereço público aparece direto na oferta.
  ipv6 ||= /^a=candidate:.* udp .* [23][0-9a-f]{3}:[0-9a-f:]+ \d+ typ host/im.test(pc.localDescription.sdp);
  pc.close();
  return { ipv4: v4.size === 0 ? 'bloqueada' : v4.size === 1 ? 'fixa' : 'variavel', ipv6 };
}

function appNat(bridge, ice) {
  return new Promise((resolve) => {
    const off = bridge.engine.listen((m) => m.ev === 'nat' && finish(m.nat));
    const t = setTimeout(() => finish({ ipv4: 'incerta', ipv6: false }), 12_000);
    const finish = (r) => (clearTimeout(t), off(), resolve(r));
    bridge.engine.start().then(() => bridge.engine.send({ op: 'nat', stun: ice.flatMap((s) => s.urls).filter((u) => u.startsWith('stun:')) }));
  });
}

const kind = (p) => (p ? `${p.lan ? 'mesma rede' : 'pela internet'}${p.ipv6 ? ', IPv6' : ''} (${p.local}/${p.remote})` : '?');

export async function networkReport({ session, publisher, watchers }) {
  const bridge = globalThis.ghostseat;
  const nat = bridge ? await appNat(bridge, session.ice) : await browserNat(session.ice);
  const lines = [
    `Teste de conexão (${bridge ? `aplicativo, ${bridge.platform}` : 'navegador'})`,
    `Rede: ${NAT[nat.ipv4] ?? nat.ipv4}. IPv6: ${nat.ipv6 ? 'sim' : 'não'}.${nat.cgnat ? ' CGNAT da operadora.' : ''}`,
  ];
  watchers.forEach((w, i) => {
    const n = w.numbers;
    if (w.status === 'live' && n) lines.push(`Assistindo ${i + 1}: conectou em ${(n.took / 1000).toFixed(1)} s, ${kind(n.path)}, ${n.fps} fps, ${n.mbps} Mbps, ida e volta ${n.rtt} ms, espera ${n.buffer} ms, ${n.lost} pacotes perdidos.`);
    else lines.push(`Assistindo ${i + 1}: não conectou (${w.reason || w.status}).`);
  });
  if (publisher?.status === 'live') {
    let i = 0;
    for (const v of publisher.viewers.values()) lines.push(`Enviando ${++i}: conectou em ${((v.after ?? 0) / 1000).toFixed(1)} s, ${kind(v.path)}, ${v.sentKbps ?? 0} kbps, ida e volta ${v.rttMs ?? '?'} ms, perda ${Math.round((v.loss ?? 0) * 100)}%.`);
    if (!publisher.viewers.size) lines.push('Enviando: ninguém conectou.');
  }
  return lines.join('\n');
}
