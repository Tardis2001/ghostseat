// Soma a memória e o processador de um aplicativo inteiro, com todos os processos dele (Linux).
// Uso: node scripts/medir.mjs <pid ou nome do processo principal> [segundos]
import { readdirSync, readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { pathToFileURL } from 'node:url';

const read = (f) => {
  try {
    return readFileSync(f, 'utf8');
  } catch {
    return '';
  }
};

function table() {
  const all = new Map();
  for (const d of readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    const stat = read(`/proc/${d}/stat`);
    const end = stat.lastIndexOf(')');
    if (end < 0) continue;
    const f = stat.slice(end + 2).split(' ');
    all.set(Number(d), { name: stat.slice(stat.indexOf('(') + 1, end), parent: Number(f[1]), ticks: Number(f[11]) + Number(f[12]) });
  }
  return all;
}

export function tree(root) {
  const all = table();
  const start = typeof root === 'number' ? [root] : [...all].filter(([, p]) => p.name === root && all.get(p.parent)?.name !== root).map(([pid]) => pid);
  const pids = new Set(start);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [pid, p] of all) if (!pids.has(pid) && pids.has(p.parent)) grew = !!pids.add(pid);
  }
  return new Map([...pids].filter((p) => all.has(p)).map((p) => [p, all.get(p)]));
}

/** Memória em MB (a parte dividida entre processos conta uma vez só) e % do processador inteiro. */
export async function measure(root, seconds = 10) {
  const a = tree(root);
  const t0 = performance.now();
  await new Promise((r) => setTimeout(r, seconds * 1000));
  const b = tree(root);
  const sec = (performance.now() - t0) / 1000;
  let ticks = 0;
  let kb = 0;
  for (const [pid, p] of b) {
    ticks += p.ticks - (a.get(pid)?.ticks ?? 0);
    kb += Number(/^Pss:\s+(\d+)/m.exec(read(`/proc/${pid}/smaps_rollup`))?.[1] ?? 0);
  }
  const oneCore = ticks / 100 / sec;
  return { processos: b.size, memoriaMB: Math.round(kb / 1024), cpuPct: Number(((oneCore * 100) / availableParallelism()).toFixed(2)), cpuDeUmNucleoPct: Number((oneCore * 100).toFixed(1)) };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const who = /^\d+$/.test(process.argv[2]) ? Number(process.argv[2]) : process.argv[2];
  console.log(await measure(who, Number(process.argv[3] ?? 10)));
}
