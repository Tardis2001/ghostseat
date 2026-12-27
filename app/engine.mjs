// O motor roda num processo separado: abre ao transmitir e fecha depois. Se ele cair, a sala
// continua aberta. A conversa é uma mensagem JSON por linha.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const OPS = new Set(['start', 'stop', 'nat', 'offer', 'candidate', 'drop', 'calls', 'tune', 'bench']);

export class Engine {
  #child = null;
  #ready = null;
  #emit;
  #path;

  /** `emit` recebe cada aviso do motor. */
  constructor(emit, dirs) {
    this.#emit = emit;
    const file = `ghostseat-motor${process.platform === 'win32' ? '.exe' : ''}`;
    this.#path = dirs.map((d) => join(d, file)).find(existsSync);
  }

  start() {
    if (this.#ready) return this.#ready;
    if (!this.#path) return Promise.reject(new Error('motor não encontrado'));
    const child = (this.#child = spawn(this.#path, [], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true }));
    this.#ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('o motor não respondeu')), 10_000);
      const gone = (why) => {
        clearTimeout(timer);
        reject(new Error(why));
        if (this.#child !== child) return;
        this.#child = this.#ready = null;
        this.#emit({ ev: 'exit' });
      };
      child.on('error', (e) => gone(e.message));
      child.on('exit', (code, signal) => gone(`o motor fechou (${signal ?? code})`));
      child.stdin.on('error', () => {});
      createInterface({ input: child.stdout }).on('line', (line) => {
        let m;
        try {
          m = JSON.parse(line);
        } catch {
          return;
        }
        if (m.ev === 'ready') {
          clearTimeout(timer);
          resolve({ screen: m.screen === true });
        } else if (this.#child === child) this.#emit(m);
      });
    });
    return this.#ready;
  }

  send(m) {
    if (this.#child && m && OPS.has(m.op)) this.#child.stdin.write(`${JSON.stringify(m)}\n`);
  }

  stop() {
    const child = this.#child;
    this.#child = this.#ready = null;
    if (!child) return;
    // Fechar a entrada pede para sair com calma. Se travar, encerra à força.
    child.stdin.end();
    const timer = setTimeout(() => child.kill('SIGKILL'), 4000);
    child.once('exit', () => clearTimeout(timer));
  }
}
