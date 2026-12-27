import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hide, log, logText, redact } from '../web/js/log.mjs';

test('the log carries nothing personal', () => {
  hide('Ana', 'Zé Carlos', 'gato123');
  for (const [dirty, clean] of [
    ['ANA joined with Zé Carlos', '[name] joined with [name]'],
    ['the banana and Anacleto stay', 'the banana and Anacleto stay'],
    ['password gato123', 'password [name]'],
    ['candidate 192.0.2.10:5000 typ host', 'candidate [ip] typ host'],
    ['udp 2001:db8:85a3::8a2e:370:7334 9', 'udp [ip] 9'],
    ['fe80::1%eth0 and ::1', '[ip] and [ip]'],
    ['a1b2c3d4-0000.local', '[ip]'],
    ['open https://example.com/s/abcd-efgh-jkmn now', 'open [link] now'],
    ['room abcd-efgh-jkmn', 'room [room]'],
    ['ghostseat://join?room=x&name=y', '[link]'],
    ['in /home/usuario/Videos/x.mp4', 'in [personal folder]/Videos/x.mp4'],
    ['in C:\\Users\\usuario\\AppData', 'in [personal folder]\\AppData'],
    ['joao@example.com', '[e-mail]'],
    ['x'.repeat(80), '[code]'],
    // What helps to find the problem stays.
    ['1280x720@60 vaapi 03:12:45 12.5 fps', '1280x720@60 vaapi 03:12:45 12.5 fps'],
    ['GStreamer 1.28.9: error 0x80070005', 'GStreamer 1.28.9: error 0x80070005'],
  ]) assert.equal(redact(dirty), clean);
});

test('the log has a maximum size', () => {
  for (let i = 0; i < 2000; i++) log('test', `line ${i} ${'word '.repeat(300)}`);
  const text = logText(['Network: ordinary']);
  assert.ok(text.length < 400 * 330 + 500);
  assert.match(text, /line 1999/);
  assert.doesNotMatch(text, /line 1000 /);
  assert.match(text, /Network: ordinary/);
});
