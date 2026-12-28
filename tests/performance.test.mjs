import assert from 'node:assert/strict';
import { test } from 'node:test';
import { capQuality, current, CUSTOM, custom, load, MINIMUM, MODES, modeOf, save, uploadText } from '../web/js/settings.mjs';
import { lighter, short, Strain } from '../web/js/strain.mjs';

const limits = MODES.auto.limits;
const fine = { usage: { cpu: 3, memMB: 300 }, system: { cpu: 40, freeMemMB: 5000 }, fps: 60, wantFps: 60, limits };
const heavy = { ...fine, usage: { cpu: 50, memMB: 300 } };

test('finds what is short', () => {
  assert.deepEqual(short(fine), []);
  assert.deepEqual(short(heavy), ['cpu']);
  assert.deepEqual(short({ ...fine, fps: 40 }), ['frames']);
  assert.deepEqual(short({ ...fine, fps: -1 }), [], 'nobody watching');
  assert.deepEqual(short({ ...fine, fps: 0, wantFps: 0 }), [], 'just started, or not streaming');
  assert.deepEqual(short({ ...fine, usage: { cpu: 3, memMB: 1200 } }), ['memory']);
  assert.deepEqual(short({ ...fine, system: { cpu: 99, freeMemMB: 200 }, usage: { cpu: 5, memMB: 1200 } }), ['full', 'computer'], 'the whole computer says more than the app');
  assert.deepEqual(short({ ...heavy, limits: { ...limits, cpuPct: 0 } }), [], 'the person turned it off');
});

test('warns once, after a while, and a short dip says nothing', () => {
  const warnings = (samples) => {
    const s = new Strain();
    return samples.flatMap((x, i) => s.step(x).map((cause) => [i, cause]));
  };
  const slow = { ...fine, fps: 30 };
  assert.deepEqual(warnings([slow, slow, slow, slow, fine, slow, slow, slow, slow]), []);
  assert.deepEqual(warnings(Array(60).fill(slow)), [[4, 'frames']], 'it does not repeat while it lasts');
  assert.deepEqual(warnings([heavy, heavy, heavy, heavy, fine, heavy, heavy, heavy]), [[2, 'cpu'], [7, 'cpu']]);
  assert.deepEqual(warnings(Array(9).fill({ ...heavy, fps: 30 })), [[2, 'cpu'], [4, 'frames']], 'one does not hide the other');
});

test('the button of the warning goes one step down', () => {
  assert.deepEqual(['1080p60', '720p60', '1080p30', '720p30', '360p30'].map(lighter), ['1080p30', '720p30', '720p30', '480p30', null]);
});

test('the dialog says the bitrate that will really be used', () => {
  assert.match(uploadText('720p60', limits), /cerca de 4 Mbps/);
  assert.match(uploadText('720p60', { ...limits, bitrateMbps: 7.5 }), /até 7,5 Mbps.*configurações/);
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
