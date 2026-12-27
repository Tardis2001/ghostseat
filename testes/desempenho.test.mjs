import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Governor, ladder, pressure } from '../web/js/governor.mjs';
import { capQuality, current, CUSTOM, custom, load, MINIMUM, MODES, modeOf, save } from '../web/js/settings.mjs';

const limits = MODES.auto.limits;
const fine = { usage: { cpu: 3, memMB: 300 }, system: { cpu: 40, freeMemMB: 5000 }, fps: 60, wantFps: 60, limits };
const heavy = { ...fine, usage: { cpu: 50, memMB: 300 } };

function drive(g, sample, steps, seconds, from) {
  const seen = [];
  for (let t = 0; t < seconds; t += 2) if (g.step(from + t * 1000, sample, steps)) seen.push([t, g.level]);
  return seen;
}

test('acha de onde vem o aperto', () => {
  assert.equal(pressure(fine), null);
  assert.equal(pressure(heavy), 'processador');
  assert.equal(pressure({ ...fine, fps: 40 }), 'placa');
  assert.equal(pressure({ ...fine, fps: -1 }), null, 'ninguém assistindo não é aperto');
  assert.equal(pressure({ ...fine, usage: { cpu: 3, memMB: 1200 } }), 'memoria');
  assert.equal(pressure({ ...fine, system: { cpu: 99, freeMemMB: 5000 }, usage: { cpu: 5, memMB: 300 } }), 'processador');
  assert.equal(pressure({ ...heavy, limits: { ...limits, cpuPct: 0 } }), null, 'sem limite');
});

test('reduz na ordem combinada: efeitos, câmera, assistir, imagem e por último os quadros', () => {
  const steps = Governor.steps({ camera: true, watching: true, quality: '1080p60' });
  assert.deepEqual(steps, ['efeitos', 'camera', 'assistir', '720p60', '480p60', '480p30']);
  const g = new Governor();
  assert.deepEqual(g.plan(steps, '1080p60'), { effects: true, camera: true, watching: true, quality: '1080p60' });
  drive(g, heavy, steps, 14, 0);
  assert.deepEqual(g.plan(steps, '1080p60'), { effects: false, camera: false, watching: true, quality: '1080p60' });
  drive(g, heavy, steps, 200, 14_000);
  assert.deepEqual(g.plan(steps, '1080p60'), { effects: false, camera: false, watching: false, quality: '480p30' });
  assert.equal(g.level, steps.length);
});

test('uma medida ruim isolada não muda nada', () => {
  const steps = Governor.steps({ quality: '720p60' });
  const g = new Governor();
  for (let i = 0; i < 40; i++) assert.equal(g.step(i * 2000, i % 3 ? fine : heavy, steps), false);
});

test('devolve com folga, e espera mais se piorar logo depois', () => {
  const steps = Governor.steps({ quality: '720p60' });
  const g = new Governor();
  drive(g, heavy, steps, 6, 0);
  assert.equal(g.level, 1);
  const up = drive(g, fine, steps, 120, 6000);
  assert.equal(up.length, 1);
  assert.ok(up[0][0] >= 42 && up[0][0] <= 48, `voltou em ${up[0][0]} s`);
  drive(g, heavy, steps, 6, 56_000);
  assert.equal(g.level, 1);
  const again = drive(g, fine, steps, 200, 62_000);
  assert.ok(again[0][0] >= 85, `voltou cedo demais: ${again[0][0]} s`);
  // Close to the limit is not room to spare.
  drive(g, heavy, steps, 6, 400_000);
  assert.deepEqual(drive(g, { ...fine, usage: { cpu: 28, memMB: 300 } }, steps, 300, 406_000), []);
});

test('os perfis prontos são só valores dos mesmos limites', () => {
  const keys = Object.keys(limits).sort();
  for (const [id, m] of Object.entries(MODES)) {
    assert.deepEqual(Object.keys(m.limits).sort(), keys);
    assert.equal(modeOf(m.limits), id);
    for (const [k, min] of Object.entries(MINIMUM)) assert.ok(m.limits[k] === 0 || m.limits[k] >= min, `${id}: ${k}`);
  }
  assert.equal(modeOf({ ...limits, cpuPct: 11 }), null);
  assert.deepEqual(load(), limits, 'sem nada guardado, começa no Automático');
  assert.equal(capQuality('1080p60', '720p30'), '720p30');
  assert.equal(capQuality('480p30', '720p30'), '480p30');
  assert.deepEqual(ladder('480p30'), []);
});

test('mexer num perfil vira Personalizado, que fica guardado, e as escolhas da 0.4.0 continuam valendo', () => {
  const box = new Map();
  globalThis.localStorage = { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, String(v)) };
  const old = (limits) => box.set('ghostseat.desempenho', JSON.stringify(limits));
  try {
    const { bitrateMbps, ...light } = MODES.leve.limits;
    assert.equal(bitrateMbps, 0);
    old(light);
    assert.equal(current().mode, 'leve', 'a 0.4.0 guardava só os limites');
    old({ memMB: 800, cpuPct: 20, cores: 0, gpu: true, maxSend: '720p60', maxWatch: 'normal', uploadMbps: 0 });
    assert.deepEqual(current(), { mode: 'auto', limits: MODES.auto.limits }, 'o Equilibrado, que saiu, vira Automático');
    old({ ...light, cpuPct: 25 });
    assert.deepEqual([current().mode, load().cpuPct, load().memMB], [CUSTOM, 25, 600]);

    save(CUSTOM, { ...MODES.leve.limits, memMB: 700, bitrateMbps: 6 });
    save('qualidade', MODES.qualidade.limits);
    assert.deepEqual(current(), { mode: 'qualidade', limits: MODES.qualidade.limits });
    assert.deepEqual([custom().memMB, custom().bitrateMbps], [700, 6], 'os valores do Personalizado ficam guardados');
    save(CUSTOM, { ...limits, bitrateMbps: 900, memMB: 10 });
    assert.deepEqual([load().bitrateMbps, load().memMB], [20, 450], 'nunca fora do seguro');
  } finally {
    delete globalThis.localStorage;
  }
});
