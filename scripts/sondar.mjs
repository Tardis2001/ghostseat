// Mede a hospedagem de verdade. Uso: node scripts/sondar.mjs https://endereco CHAVE [ws|hold|info|carga]
const [base, key, what = 'info'] = process.argv.slice(2);
const at = (p) => `${base}/_sonda/${key}/${p}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const since = (t) => `${((Date.now() - t) / 1000).toFixed(1)}s`;

if (what === 'info') {
  const seen = new Map();
  for (let i = 0; i < 20; i++) {
    const t = performance.now();
    const r = await (await fetch(at('info'), { headers: { connection: i % 2 ? 'close' : 'keep-alive' } })).json();
    seen.set(`${r.id}/${r.pid}`, (seen.get(`${r.id}/${r.pid}`) ?? 0) + 1);
    if (i === 0) console.log(r);
    if (i > 14) console.log(`resposta em ${Math.round(performance.now() - t)} ms`);
  }
  console.log('processos vistos:', Object.fromEntries(seen));
  const many = await Promise.all(Array.from({ length: 30 }, () => fetch(at('info')).then((r) => (r.ok ? r.json() : { id: r.status }))));
  console.log('30 ao mesmo tempo:', [...new Set(many.map((m) => m.id))]);
}
if (what === 'hold') {
  for (const ms of [5000, 25_000, 50_000, 90_000, 130_000]) {
    const t = Date.now();
    const r = await fetch(at(`hold?ms=${ms}`)).then((x) => x.status, (e) => e.cause?.code ?? e.message);
    console.log(`espera de ${ms / 1000}s: ${r} depois de ${since(t)}`);
  }
}
if (what === 'stream') {
  const t = Date.now();
  const r = await fetch(at('stream?ms=20000'));
  let n = 0;
  for await (const c of r.body) if (n++ < 4 || n % 8 === 0) console.log(`pedaço ${n} (${c.length} bytes) em ${since(t)}`);
  console.log(`fim em ${since(t)}`);
}
if (what === 'ws') {
  const t = Date.now();
  const ws = new WebSocket(at('ws').replace(/^http/, 'ws'));
  let n = 0;
  ws.onopen = () => (console.log(`abriu em ${since(t)}`), ws.send('oi'));
  ws.onmessage = (m) => ++n <= 2 && console.log('chegou:', m.data.slice(0, 20));
  ws.onerror = (e) => console.log('erro:', e.message ?? e.error?.message ?? 'sem detalhe');
  ws.onclose = (e) => (console.log(`fechou (${e.code}) depois de ${since(t)}, ${n} mensagens`), process.exit());
  await sleep(Number(process.argv[5] ?? 600) * 1000);
  console.log(`ainda aberto depois de ${since(t)}, ${n} mensagens`);
  process.exit();
}
if (what === 'vigia') {
  // Vê se o processo troca ou dorme: uma consulta a cada N segundos.
  let last;
  for (;;) {
    const r = await fetch(at('info')).then((x) => x.json(), (e) => ({ id: `falha ${e.cause?.code ?? ''}` }));
    if (r.id !== last?.id) console.log(new Date().toISOString(), `processo ${r.id}, no ar há ${r.up}s; o anterior tinha ${last?.up ?? '-'}s`);
    last = r;
    await sleep(Number(process.argv[5] ?? 60) * 1000);
  }
}
