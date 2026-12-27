// Measures the real host. Usage: node scripts/probe.mjs https://address KEY [ws|hold|info|load]
const [base, key, what = 'info'] = process.argv.slice(2);
const at = (p) => `${base}/_probe/${key}/${p}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const since = (t) => `${((Date.now() - t) / 1000).toFixed(1)}s`;

if (what === 'info') {
  const seen = new Map();
  for (let i = 0; i < 20; i++) {
    const t = performance.now();
    const r = await (await fetch(at('info'), { headers: { connection: i % 2 ? 'close' : 'keep-alive' } })).json();
    seen.set(`${r.id}/${r.pid}`, (seen.get(`${r.id}/${r.pid}`) ?? 0) + 1);
    if (i === 0) console.log(r);
    if (i > 14) console.log(`answer in ${Math.round(performance.now() - t)} ms`);
  }
  console.log('processes seen:', Object.fromEntries(seen));
  const many = await Promise.all(Array.from({ length: 30 }, () => fetch(at('info')).then((r) => (r.ok ? r.json() : { id: r.status }))));
  console.log('30 at the same time:', [...new Set(many.map((m) => m.id))]);
}
if (what === 'hold') {
  for (const ms of [5000, 25_000, 50_000, 90_000, 130_000]) {
    const t = Date.now();
    const r = await fetch(at(`hold?ms=${ms}`)).then((x) => x.status, (e) => e.cause?.code ?? e.message);
    console.log(`wait of ${ms / 1000}s: ${r} after ${since(t)}`);
  }
}
if (what === 'stream') {
  const t = Date.now();
  const r = await fetch(at('stream?ms=20000'));
  let n = 0;
  for await (const c of r.body) if (n++ < 4 || n % 8 === 0) console.log(`piece ${n} (${c.length} bytes) at ${since(t)}`);
  console.log(`end at ${since(t)}`);
}
if (what === 'ws') {
  const t = Date.now();
  const ws = new WebSocket(at('ws').replace(/^http/, 'ws'));
  let n = 0;
  ws.onopen = () => (console.log(`opened in ${since(t)}`), ws.send('hi'));
  ws.onmessage = (m) => ++n <= 2 && console.log('arrived:', m.data.slice(0, 20));
  ws.onerror = (e) => console.log('error:', e.message ?? e.error?.message ?? 'no detail');
  ws.onclose = (e) => (console.log(`closed (${e.code}) after ${since(t)}, ${n} messages`), process.exit());
  await sleep(Number(process.argv[5] ?? 600) * 1000);
  console.log(`still open after ${since(t)}, ${n} messages`);
  process.exit();
}
if (what === 'watch') {
  // Sees if the process changes or sleeps: one request every N seconds.
  let last;
  for (;;) {
    const r = await fetch(at('info')).then((x) => x.json(), (e) => ({ id: `failure ${e.cause?.code ?? ''}` }));
    if (r.id !== last?.id) console.log(new Date().toISOString(), `process ${r.id}, up for ${r.up}s. The previous one had ${last?.up ?? '-'}s`);
    last = r;
    await sleep(Number(process.argv[5] ?? 60) * 1000);
  }
}
