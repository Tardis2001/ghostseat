import assert from 'node:assert/strict';
import test from 'node:test';
import { deviceFor } from '../app/device.mjs';

test('the computer is the same on one server and unrecognisable on another', () => {
  const a = deviceFor('https://one.example');
  if (a === null) return; // A container without an id: then a reinstall is a new person.
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(deviceFor('https://one.example'), a);
  assert.notEqual(deviceFor('https://two.example'), a);
});
