// Quanto o aplicativo inteiro está gastando, somando todos os processos dele menos o motor, que mede a
// si mesmo (motor/internal/usage).
import { readFileSync } from 'node:fs';
import { cpus, freemem } from 'node:os';

const read = (f) => {
  try {
    return readFileSync(f, 'utf8');
  } catch {
    return '';
  }
};

/** A memória de um processo, sem contar duas vezes o que é dividido com os outros. */
function memoryMB(m) {
  if (process.platform === 'linux') {
    const kb = /^Pss:\s+(\d+)/m.exec(read(`/proc/${m.pid}/smaps_rollup`))?.[1];
    if (kb) return kb / 1024;
  }
  return (m.memory.privateBytes ?? m.memory.workingSetSize) / 1024;
}

function freeMemory() {
  const kb = process.platform === 'linux' && /^MemAvailable:\s+(\d+)/m.exec(read('/proc/meminfo'))?.[1];
  return kb ? kb / 1024 : freemem() / 2 ** 20;
}

let last = null;
/** O processador do computador inteiro, em %. */
function systemCpu() {
  const now = { busy: 0, all: 0 };
  for (const { times: t } of cpus()) {
    now.all += t.user + t.nice + t.sys + t.idle + t.irq;
    now.busy += t.user + t.nice + t.sys + t.irq;
  }
  const before = last;
  last = now;
  return before && now.all > before.all ? ((now.busy - before.busy) / (now.all - before.all)) * 100 : 0;
}

/** Só nos testes: finge um computador mais fraco, somando este gasto de processador. */
const pretend = Number(process.env.GHOSTSEAT_GASTO_DE_TESTE) || 0;

export function readUsage(metrics) {
  return {
    app: {
      cpu: metrics.reduce((n, m) => n + m.cpu.percentCPUUsage, pretend),
      memMB: Math.round(metrics.reduce((n, m) => n + memoryMB(m), 0)),
    },
    system: { cpu: systemCpu(), freeMemMB: Math.round(freeMemory()) },
  };
}
