import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BITRATE, bitrates, capQuality, current, CUSTOM, custom, handmade, load, MINIMUM, MODES, modeOf, QUALITIES, save, sending, setHandmade, uploadText } from '../web/js/settings.mjs';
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

test('the bitrate comes from the level, with a number for each quality', () => {
  assert.deepEqual(Object.keys(BITRATE).sort(), [...QUALITIES].sort());
  for (const [q, [low, medium, high]] of Object.entries(BITRATE)) assert.ok(low >= 0.5 && low < medium && medium < high && high <= 50, q);
  assert.deepEqual(['low', 'medium', 'high', 'auto'].map((l) => bitrates('720p60', l, undefined)), [[4], [8], [15], [4, 8, 15]]);
  assert.deepEqual(bitrates('720p60', 'auto', 12), [12], 'set by hand, it is fixed');
  assert.deepEqual(sending('1080p60', MODES.light.limits), { quality: '720p30', levels: [2500], bitrate: 2500, upload: 0 }, 'the level is the one of the quality really used');
  assert.deepEqual(sending('720p60', MODES.auto.limits).levels, [4000, 8000, 15000]);
  assert.match(uploadText([4, 8, 15]), /^Usa até 15 Mbps de upload por espectador\.$/);
  assert.match(uploadText([7.5], 3), /até 7,5 Mbps.*22,5 Mbps com as 3 pessoas/);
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
    const { level, ...light } = MODES.light.limits;
    assert.equal(level, 'low');
    old(light);
    assert.equal(current().mode, 'light', '0.4.0 only kept the limits');
    old({ memMB: 800, cpuPct: 20, cores: 0, gpu: true, maxSend: '720p60', maxWatch: 'normal', uploadMbps: 0 });
    assert.deepEqual(current(), { mode: 'auto', limits: MODES.auto.limits }, 'Balanced, which is gone, becomes Automatic');
    old({ ...light, cpuPct: 25 });
    assert.deepEqual([current().mode, load().cpuPct, load().memMB], [CUSTOM, 25, 600]);

    save(CUSTOM, { ...MODES.light.limits, memMB: 700, level: 'high' });
    save('quality', MODES.quality.limits);
    assert.deepEqual(current(), { mode: 'quality', limits: MODES.quality.limits });
    assert.deepEqual([custom().memMB, custom().level], [700, 'high'], 'the values of Custom are kept');
    save(CUSTOM, { ...limits, level: 'enormous', memMB: 10 });
    assert.deepEqual([load().level, load().memMB], ['auto', 450], 'never outside what is safe');
    // The level changes in any profile without leaving it.
    save('light', { ...MODES.light.limits, level: 'high' });
    assert.deepEqual(current(), { mode: 'light', limits: { ...MODES.light.limits, level: 'high' } });
    // Up to 0.7 there was a single number.
    box.set('ghostseat.custom', JSON.stringify({ ...light, bitrateMbps: 14 }));
    box.set('ghostseat.performance', JSON.stringify({ mode: CUSTOM }));
    assert.equal(load().level, 'high');
    // The number of a quality is only for it.
    setHandmade('720p60', 12);
    assert.deepEqual([handmade('720p60'), handmade('1080p60')], [12, undefined]);
    setHandmade('720p60', 0);
    assert.equal(handmade('720p60'), undefined);
  } finally {
    delete globalThis.localStorage;
  }
});
