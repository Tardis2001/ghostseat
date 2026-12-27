import assert from 'node:assert/strict';
import test from 'node:test';

const heard = [];
globalThis.AudioContext = class { currentTime = 0; state = 'running'; destination = {}; };
const node = class { connect(n) { return n; } start() {} stop() {} gain = { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }; };
globalThis.GainNode = node;
globalThis.OscillatorNode = class extends node { constructor(_c, { type, frequency }) { super(); if (type === 'sine') heard.push(Math.round(frequency)); } };
const { play, changes } = await import('../web/js/ui/sounds.mjs');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const LEFT = [523, 349];
const STOPPED = [740, 494];

test('things that happen together make one sound, the one that says more', async () => {
  for (const order of [['left', 'stopped'], ['stopped', 'left'], ['cameraOff', 'stopped', 'left']]) {
    for (const s of order) play(s);
    await wait(150);
    assert.deepEqual(heard.splice(0), LEFT, order.join());
    await wait(450);
  }
  play('left');
  await wait(150);
  play('stopped'); // Late, because of the network.
  await wait(150);
  assert.deepEqual(heard.splice(0), LEFT);
  await wait(450);
  play('stopped');
  await wait(150);
  assert.deepEqual(heard.splice(0), STOPPED);
});

test('someone who leaves while streaming only leaves', () => {
  const me = { id: 'a' };
  assert.deepEqual(changes([me, { id: 'b', screen: {}, camera: true }], [me], 'a'), ['left']);
});
