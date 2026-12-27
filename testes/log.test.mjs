import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hide, log, logText, redact } from '../web/js/log.mjs';

test('o log não leva nada pessoal', () => {
  hide('Ana', 'Zé Carlos', 'gato123');
  for (const [dirty, clean] of [
    ['ANA entrou com Zé Carlos', '[nome] entrou com [nome]'],
    ['a banana e o Anacleto ficam', 'a banana e o Anacleto ficam'],
    ['senha gato123', 'senha [nome]'],
    ['candidate 192.0.2.10:5000 typ host', 'candidate [ip] typ host'],
    ['udp 2001:db8:85a3::8a2e:370:7334 9', 'udp [ip] 9'],
    ['fe80::1%eth0 e ::1', '[ip] e [ip]'],
    ['a1b2c3d4-0000.local', '[ip]'],
    ['abrir https://exemplo.com/s/abcd-efgh-jkmn agora', 'abrir [link] agora'],
    ['sala abcd-efgh-jkmn', 'sala [sala]'],
    ['ghostseat://entrar?sala=x&nome=y', '[link]'],
    ['em /home/usuario/Vídeos/x.mp4', 'em [pasta pessoal]/Vídeos/x.mp4'],
    ['em C:\\Users\\usuario\\AppData', 'em [pasta pessoal]\\AppData'],
    ['joao@exemplo.com', '[e-mail]'],
    ['x'.repeat(80), '[código]'],
    // O que serve para achar o problema continua.
    ['1280x720@60 vaapi 03:12:45 12.5 fps', '1280x720@60 vaapi 03:12:45 12.5 fps'],
    ['GStreamer 1.28.9: erro 0x80070005', 'GStreamer 1.28.9: erro 0x80070005'],
  ]) assert.equal(redact(dirty), clean);
});

test('o log tem tamanho máximo', () => {
  for (let i = 0; i < 2000; i++) log('teste', `linha ${i} ${'palavra '.repeat(200)}`);
  const text = logText(['Rede: comum']);
  assert.ok(text.length < 400 * 330 + 500);
  assert.match(text, /linha 1999/);
  assert.doesNotMatch(text, /linha 1000 /);
  assert.match(text, /Rede: comum/);
});
