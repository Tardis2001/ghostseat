import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BITRATE, bitrates, capQuality, current, CUSTOM, custom, handmade, hindrance, load, MINIMUM, MODES, modeOf, QUALITIES, save, sending, setHandmade, uploadText } from '../web/js/settings.mjs';
import { lighter, short, Strain } from '../web/js/strain.mjs';

const limits = load();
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
  assert.deepEqual(sending('1080p60', { ...limits, ...MODES.light.limits, level: 'low' }), { quality: '720p30', levels: [2500], bitrate: 2500, upload: 0 }, 'the level is the one of the quality really used');
  assert.deepEqual(sending('720p60', limits).levels, [4000, 8000, 15000]);
  assert.match(uploadText([4, 8, 15]), /^Usa até 15 Mbps de upload por espectador\.$/);
  assert.match(uploadText([7.5], 3), /até 7,5 Mbps.*22,5 Mbps com as 3 pessoas/);
});

test('the use of the computer is only about the computer, and never touches the stream', () => {
  const keys = Object.keys(MODES.auto.limits).sort();
  assert.deepEqual(keys, ['cores', 'cpuPct', 'maxSend', 'memMB']);
  for (const [id, m] of Object.entries(MODES)) {
    assert.deepEqual(Object.keys(m.limits).sort(), keys);
    assert.equal(modeOf({ ...limits, ...m.limits }), id);
    for (const [k, min] of Object.entries(MINIMUM)) if (k in m.limits) assert.ok(m.limits[k] === 0 || m.limits[k] >= min, `${id}: ${k}`);
  }
  assert.equal(modeOf({ ...limits, cpuPct: 11 }), null);
  assert.deepEqual(load(), { ...MODES.auto.limits, level: 'auto', uploadMbps: 0, maxWatch: 'normal', gpu: true }, 'with nothing saved');
  assert.equal(capQuality('1080p60', '720p30'), '720p30');
  assert.equal(capQuality('480p30', '720p30'), '480p30');
});

test('says what in the settings gets in the way of a stream', () => {
  assert.equal(hindrance(limits, [4, 8, 15]), '');
  assert.match(hindrance({ ...limits, maxSend: '720p30' }, [5]), /Os limites do computador permitem até 720p 30 FPS/);
  assert.match(hindrance({ ...limits, gpu: false }, [5]), /aceleração de hardware desligada permite até 720p 30/);
  assert.match(hindrance({ ...limits, uploadMbps: 10 }, [4, 8, 15]), /O limite de upload é de 10 Mbps/);
  assert.equal(hindrance({ ...limits, uploadMbps: 20 }, [15]), '');
});

test('what people had saved in any version still stands', () => {
  const box = new Map();
  globalThis.localStorage = { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, String(v)) };
  const saved = (performance, own) => {
    box.clear();
    if (performance) box.set('ghostseat.performance', JSON.stringify(performance));
    if (own) box.set('ghostseat.custom', JSON.stringify(own));
    return current();
  };
  const free = ({ level, uploadMbps, maxWatch }) => [level, uploadMbps, maxWatch];
  try {
    // 0.4.0: only the limits.
    const light = { memMB: 600, cpuPct: 10, cores: 0, gpu: true, maxSend: '720p30', maxWatch: 'light', uploadMbps: 0 };
    assert.equal(saved(light).mode, 'light');
    assert.deepEqual(saved({ memMB: 800, cpuPct: 20, cores: 0, gpu: true, maxSend: '720p60', maxWatch: 'normal', uploadMbps: 0 }), { mode: 'auto', limits }, 'Balanced, which is gone');
    assert.deepEqual([saved({ ...light, cpuPct: 25 }).mode, load().cpuPct, load().memMB, load().maxWatch], [CUSTOM, 25, 600, '480p30']);
    // Up to 0.7: the profile also chose the bitrate and the quality to watch.
    assert.deepEqual(free(saved({ mode: 'light' }).limits), ['low', 0, '480p30']);
    assert.deepEqual(free(saved({ mode: 'quality' }).limits), ['high', 0, 'normal']);
    assert.deepEqual(saved({ mode: 'auto' }), { mode: 'auto', limits });
    const own = saved({ mode: CUSTOM }, { memMB: 700, cpuPct: 15, cores: 2, gpu: false, maxSend: '1080p30', maxWatch: '720p30', uploadMbps: 30, bitrateMbps: 14 });
    assert.deepEqual(own, { mode: CUSTOM, limits: { memMB: 700, cpuPct: 15, cores: 2, gpu: false, maxSend: '1080p30', maxWatch: '720p30', uploadMbps: 30, level: 'high' } });

    // From now on, neither side changes the other.
    save(CUSTOM, { ...own.limits, memMB: 900 });
    assert.deepEqual([load().memMB, load().level, load().uploadMbps], [900, 'high', 30]);
    save('light', { ...load(), ...MODES.light.limits });
    assert.deepEqual([current().mode, load().memMB, ...free(load())], ['light', 600, 'high', 30, '720p30']);
    save('light', { ...load(), level: 'medium' });
    assert.deepEqual([current().mode, load().level], ['light', 'medium']);
    assert.deepEqual(custom(), { memMB: 900, cpuPct: 15, cores: 2, maxSend: '1080p30' }, 'the limits of their own are kept');
    save(CUSTOM, { ...limits, level: 'enormous', memMB: 10 });
    assert.deepEqual([load().level, load().memMB], ['auto', 450], 'never outside what is safe');

    // The number of a quality is only for it.
    setHandmade('720p60', 12);
    assert.deepEqual([handmade('720p60'), handmade('1080p60')], [12, undefined]);
    setHandmade('720p60', 0);
    assert.equal(handmade('720p60'), undefined);
  } finally {
    delete globalThis.localStorage;
  }
});
