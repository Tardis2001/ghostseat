// O motor roda num processo separado: abre ao transmitir e fecha depois. Se ele cair, a sala
// continua aberta. A conversa é uma mensagem JSON por linha.
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { host, sandbox } from './sandbox.mjs';

const OPS = new Set(['start', 'stop', 'nat', 'offer', 'candidate', 'drop', 'tune', 'bench', 'source', 'float']);

export class Engine {
  #child = null;
  #ready = null;
  #emit;
  #path;
  #env;
  #cache;
  #turn = null;
  #log;

  /** `emit` recebe cada aviso do motor, e `log` cada linha do registro dele. `cache` é uma pasta para guardar o que acelera a abertura. */
  constructor(emit, log, dirs, cache) {
    this.#emit = emit;
    this.#log = log;
    this.#cache = cache;
    const file = `ghostseat-motor${process.platform === 'win32' ? '.exe' : ''}`;
    this.#path = dirs.map((d) => join(d, file)).find(existsSync);
  }

  start() {
    if (this.#ready) return this.#ready;
    if (!this.#path) return Promise.reject(new Error('motor não encontrado'));
    const turn = (this.#turn = {});
    return (this.#ready = this.#environment().then((env) => {
      if (this.#turn !== turn) throw new Error('cancelado');
      return this.#open(env);
    }));
  }

  /**
   * No Linux, usa o GStreamer do sistema quando ele tem tudo: ele combina com a placa de vídeo dali.
   * Senão, usa as peças que vieram com o aplicativo.
   */
  async #environment() {
    const dir = dirname(this.#path);
    const plain = sandbox ? { ...process.env, GHOSTSEAT_SANDBOX: sandbox.instance, GHOSTSEAT_SANDBOX_PID: String(process.pid) } : process.env;
    if (process.platform !== 'linux' || !existsSync(join(dir, 'lib'))) return plain;
    this.#env ??= await new Promise((resolve) => {
      const own = {
        ...plain,
        LD_LIBRARY_PATH: [host.path(join(dir, 'lib')), sandbox ? '' : process.env.LD_LIBRARY_PATH].filter(Boolean).join(':'),
        GST_PLUGIN_PATH_1_0: '',
        GST_PLUGIN_SYSTEM_PATH_1_0: host.path(join(dir, 'gstreamer-1.0')),
        GST_REGISTRY_1_0: join(this.#cache, 'gstreamer.bin'),
        GST_REGISTRY_FORK: 'no',
      };
      const [file, args, env] = host.command(this.#path, ['--conferir'], plain);
      execFile(file, args, { timeout: 15_000, env }, (error) => resolve(error ? own : plain));
    });
    return this.#env;
  }

  #open(env) {
    const [file, args, vars] = host.command(this.#path, [], env);
    const child = (this.#child = spawn(file, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: vars }));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('o motor não respondeu')), 10_000);
      const gone = (why) => {
        clearTimeout(timer);
        reject(new Error(why));
        if (this.#child !== child) return;
        this.#log(why);
        this.#child = this.#ready = null;
        this.#emit({ ev: 'exit' });
      };
      child.on('error', (e) => gone(e.message));
      child.on('exit', (code, signal) => gone(`o motor fechou (${signal ?? code})`));
      child.stdin.on('error', () => {});
      createInterface({ input: child.stderr }).on('line', (line) => {
        if (process.env.GHOSTSEAT_DEPURAR) console.error(line);
        // A hora do computador não interessa: a tela põe o tempo dela.
        this.#log(line.replace(/^time=\S+ /, '').replace(/^level=INFO msg=/, ''));
      });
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
  }

  send(m) {
    if (this.#child && m && OPS.has(m.op)) this.#child.stdin.write(`${JSON.stringify(m)}\n`);
  }

  stop() {
    const child = this.#child;
    this.#child = this.#ready = this.#turn = null;
    if (!child) return;
    // Fechar a entrada pede para sair com calma. Se travar, encerra à força.
    child.stdin.end();
    const timer = setTimeout(() => child.kill(sandbox ? 'SIGTERM' : 'SIGKILL'), 4000);
    child.once('exit', () => clearTimeout(timer));
  }
}
