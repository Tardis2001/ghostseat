// Um navegador com o microfone em uso, que pode estar numa chamada: a janela de transmitir avisa, o som dele
// fica de fora por padrão e entra se a pessoa marcar. Só no Linux com PipeWire, sem barulho e sem microfone:
// o "navegador" é uma cópia do pw-cat, que toca e grava numa saída de som falsa. Uso: node testes/chamada.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { answer, button, createRoom, joinRoom, openApp, openBrowser, playing, run, Server, shots, step } from './apoio.mjs';

const sink = `ghostseat-teste-${process.pid}`;
const mod = execFileSync('pactl', ['load-module', 'module-null-sink', `sink_name=${sink}`]).toString().trim();
const dir = mkdtempSync(join(tmpdir(), 'ghostseat-navegador-'));
const firefox = join(dir, 'firefox');
copyFileSync('/usr/bin/pw-cat', firefox);
const kids = [
  spawn('sh', ['-c', `cat /dev/urandom | "${firefox}" --playback --raw --format s16 --rate 48000 --channels 2 --volume 0.1 --target ${sink} -`], { detached: true, stdio: 'ignore' }),
  spawn(firefox, ['--record', '--raw', '--target', `${sink}.monitor`, '/dev/null'], { detached: true, stdio: 'ignore' }),
];
const server = await new Server(7823).start();

const level = (page) => page.evaluate(async () => {
  const v = document.querySelector('.quadro.tela video');
  const ctx = new AudioContext();
  await ctx.resume();
  const an = ctx.createAnalyser();
  ctx.createMediaStreamSource(new MediaStream(v.srcObject.getAudioTracks())).connect(an);
  const buf = new Float32Array(an.fftSize);
  let top = 0;
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 50));
    an.getFloatTimeDomainData(buf);
    top = Math.max(top, ...buf.map(Math.abs));
  }
  await ctx.close();
  return top;
});

try {
  await run(async () => {
    const ana = await openApp('ana', { server: server.url, size: [1280, 860] });
    const link = await createRoom(ana, 'Ana');
    const bia = await openBrowser('bia');
    await joinRoom(bia, 'Bia', link);
    const box = ana.getByRole('dialog');
    const include = box.getByRole('checkbox', { name: /Incluir o som do/ });
    const begin = async (on) => {
      await button(ana, 'Transmitir').click();
      await include.waitFor({ timeout: 6000 });
      assert.equal(await include.isChecked(), false, 'a proteção tem de começar ligada');
      await box.getByText('Tela inteira', { exact: true }).click();
      if (on) await include.check();
      await ana.screenshot({ path: join(shots, 'chamada.png') });
      await box.getByRole('button', { name: 'Transmitir' }).click();
      await playing(bia);
      await ana.waitForTimeout(1500);
    };
    await begin(false);
    assert.ok((await level(bia)) < 0.001, 'o som do navegador em chamada vazou');
    await button(ana, 'Parar de transmitir').click();
    await answer(ana, 'Parar');
    await begin(true);
    assert.ok((await level(bia)) > 0.005, 'a pessoa marcou, e o som não foi');
    step('o som de um navegador em chamada fica de fora, e entra se a pessoa marcar');
  }, server);
} finally {
  for (const k of kids) process.kill(-k.pid);
  execFileSync('pactl', ['unload-module', mod]);
  rmSync(dir, { recursive: true, force: true });
}
