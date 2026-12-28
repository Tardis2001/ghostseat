import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Frames, Governor, ladder, lighter, pressure } from '../web/js/governor.mjs';
import { capQuality, current, CUSTOM, custom, load, MINIMUM, MODES, modeOf, save } from '../web/js/settings.mjs';

const limits = MODES.auto.limits;
const fine = { usage: { cpu: 3, memMB: 300 }, system: { cpu: 40, freeMemMB: 5000 }, limits };
const heavy = { ...fine, usage: { cpu: 50, memMB: 300 } };

function drive(g, sample, steps, seconds, from) {
  const seen = [];
  for (let t = 0; t < seconds; t += 2) if (g.step(from + t * 1000, sample, steps)) seen.push([t, g.level]);
  return seen;
}

test('finds where the pressure comes from', () => {
  assert.equal(pressure(fine), null);
  assert.equal(pressure(heavy), 'cpu');
  assert.equal(pressure({ ...fine, usage: { cpu: 3, memMB: 1200 } }), 'memory');
  assert.equal(pressure({ ...fine, system: { cpu: 99, freeMemMB: 5000 }, usage: { cpu: 5, memMB: 300 } }), 'cpu');
  assert.equal(pressure({ ...heavy, limits: { ...limits, cpuPct: 0 } }), null, 'no limit');
});

test('reduces in the agreed order: effects, camera, watching, picture and last the frames', () => {
  const steps = Governor.steps({ camera: true, watching: true, quality: '1080p60' });
  assert.deepEqual(steps, ['effects', 'camera', 'watching', '720p60', '480p60', '480p30']);
  const g = new Governor();
  assert.deepEqual(g.plan(steps, '1080p60'), { effects: true, camera: true, watching: true, quality: '1080p60' });
  drive(g, heavy, steps, 14, 0);
  assert.deepEqual(g.plan(steps, '1080p60'), { effects: false, camera: false, watching: true, quality: '1080p60' });
  drive(g, heavy, steps, 200, 14_000);
  assert.deepEqual(g.plan(steps, '1080p60'), { effects: false, camera: false, watching: false, quality: '480p30' });
  assert.equal(g.level, steps.length);
});

test('a single bad reading changes nothing', () => {
  const steps = Governor.steps({ quality: '720p60' });
  const g = new Governor();
  for (let i = 0; i < 40; i++) assert.equal(g.step(i * 2000, i % 3 ? fine : heavy, steps), false);
});

test('missing frames only warn, once, and a short dip says nothing', () => {
  const warnings = (readings, wantFps = 60) => {
    const f = new Frames();
    return readings.map((fps) => f.step({ fps, wantFps })).filter(Boolean).length;
  };
  assert.equal(warnings([30, 30, 30, 30, 60, 30, 30, 30, 30]), 0);
  assert.equal(warnings(Array(60).fill(30)), 1, 'it does not repeat while it lasts');
  assert.equal(warnings([...Array(6).fill(30), 60, ...Array(6).fill(30)]), 2);
  assert.equal(warnings(Array(20).fill(-1)), 0, 'nobody watching');
  assert.equal(warnings(Array(20).fill(20), 0), 0, 'just started');
  assert.deepEqual(['1080p60', '720p60', '720p30', '360p30'].map(lighter), ['1080p30', '720p30', '480p30', null]);
});

test('gives back when there is room, and waits longer if it gets worse right after', () => {
  const steps = Governor.steps({ quality: '720p60' });
  const g = new Governor();
  drive(g, heavy, steps, 6, 0);
  assert.equal(g.level, 1);
  const up = drive(g, fine, steps, 120, 6000);
  assert.equal(up.length, 1);
  assert.ok(up[0][0] >= 42 && up[0][0] <= 48, `came back at ${up[0][0]} s`);
  drive(g, heavy, steps, 6, 56_000);
  assert.equal(g.level, 1);
  const again = drive(g, fine, steps, 200, 62_000);
  assert.ok(again[0][0] >= 85, `voltou cedo demais: ${again[0][0]} s`);
  // Close to the limit is not room to spare.
  drive(g, heavy, steps, 6, 400_000);
  assert.deepEqual(drive(g, { ...fine, usage: { cpu: 28, memMB: 300 } }, steps, 300, 406_000), []);
});

test('the ready-made profiles are only values of the same limits', () => {
  const keys = Object.keys(limits).sort();
  for (const [id, m] of Object.entries(MODES)) {
    assert.deepEqual(Object.keys(m.limits).sort(), keys);
    assert.equal(modeOf(m.limits), id);
    for (const [k, min] of Object.entries(MINIMUM)) assert.ok(m.limits[k] === 0 || m.limits[k] >= min, `${id}: ${k}`);
  }
  assert.equal(modeOf({ ...limits, cpuPct: 11 }), null);
  assert.deepEqual(load(), limits, 'with nothing saved, it starts at Automatic');
  assert.equal(capQuality('1080p60', '720p30'), '720p30');
  assert.equal(capQuality('480p30', '720p30'), '480p30');
  assert.deepEqual(ladder('480p30'), []);
});

test('touching a profile becomes Custom, which is kept, and the choices of 0.4.0 still stand', () => {
  const box = new Map();
  globalThis.localStorage = { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, String(v)) };
  const old = (limits) => box.set('ghostseat.performance', JSON.stringify(limits));
  try {
    const { bitrateMbps, ...light } = MODES.light.limits;
    assert.equal(bitrateMbps, 0);
    old(light);
    assert.equal(current().mode, 'light', '0.4.0 only kept the limits');
    old({ memMB: 800, cpuPct: 20, cores: 0, gpu: true, maxSend: '720p60', maxWatch: 'normal', uploadMbps: 0 });
    assert.deepEqual(current(), { mode: 'auto', limits: MODES.auto.limits }, 'Balanced, which is gone, becomes Automatic');
    old({ ...light, cpuPct: 25 });
    assert.deepEqual([current().mode, load().cpuPct, load().memMB], [CUSTOM, 25, 600]);

    save(CUSTOM, { ...MODES.light.limits, memMB: 700, bitrateMbps: 6 });
    save('quality', MODES.quality.limits);
    assert.deepEqual(current(), { mode: 'quality', limits: MODES.quality.limits });
    assert.deepEqual([custom().memMB, custom().bitrateMbps], [700, 6], 'the values of Custom are kept');
    save(CUSTOM, { ...limits, bitrateMbps: 900, memMB: 10 });
    assert.deepEqual([load().bitrateMbps, load().memMB], [50, 450], 'never outside what is safe');
  } finally {
    delete globalThis.localStorage;
  }
});
