// A temporary https address for a server at home, without touching the router: Cloudflare's quick tunnel. Their
// program is only downloaded if the person asks for it, from their own releases, and only used if it is exactly the
// file checked here. Cloudflare sees the signaling, never the video.
import { spawn } from 'node:child_process';
import { chmodSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const VERSION = '2026.12.2';
const FILES = {
  linux: { name: 'cloudflared-linux-amd64', size: 40733367, sha256: '758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2' },
  win32: { name: 'cloudflared-windows-amd64.exe', size: 56006800, sha256: '6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264' },
};
const ADDRESS = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;
const READY_MS = 30_000;
/** It stopped by itself: try again, a little later each time. */
const AGAIN_MS = [2000, 5000, 15_000, 60_000];

/** `state.status`: off, downloading, starting, on or failed. `download` is the one of app/updates.mjs. */
export class Tunnel {
  #dir;
  #download;
  #onChange;
  #log;
  #child = null;
  #turn = 0;
  #timer = null;
  #tries = 0;

  constructor({ dir, download, onChange, log = () => {}, file = process.env.GHOSTSEAT_TEST_TUNNEL }) {
    this.#dir = dir;
    this.#download = download;
    this.#onChange = onChange;
    this.#log = log;
    this.file = file || (FILES[process.platform] && join(dir, `cloudflared-${VERSION}${process.platform === 'win32' ? '.exe' : ''}`));
    this.state = { status: 'off', address: '', percent: null };
  }

  /** Megabytes still to download, or zero. */
  get missing() {
    return this.file && !existsSync(this.file) ? Math.round(FILES[process.platform].size / 1e6) : 0;
  }

  #set(change) {
    this.state = { ...this.state, ...change };
    this.#onChange(this.state);
  }

  async start(port) {
    this.stop();
    const turn = ++this.#turn;
    const current = () => turn === this.#turn;
    try {
      if (!this.file) throw new Error('not available on this system');
      if (this.missing) {
        this.#set({ status: 'downloading', percent: 0 });
        const f = FILES[process.platform];
        await this.#download(`https://github.com/cloudflare/cloudflared/releases/download/${VERSION}/${f.name}`, this.file, { ...f, progress: (percent) => current() && this.#set({ percent }) });
        chmodSync(this.file, 0o755);
      }
      if (!current()) return;
      this.#set({ status: 'starting', address: '', percent: null });
      this.#open(port, turn);
    } catch (e) {
      this.#log(`tunnel: ${e.message}`);
      if (current()) this.#set({ status: 'failed', percent: null });
    }
  }

  #open(port, turn) {
    const child = (this.#child = spawn(this.file, ['tunnel', '--no-autoupdate', '--url', `http://localhost:${port}`], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true }));
    let tail = '';
    const late = setTimeout(() => child.kill(), READY_MS);
    child.stderr.setEncoding('utf8').on('data', (text) => {
      if (this.state.status === 'on') return;
      tail = (tail + text).slice(-8000);
      const address = ADDRESS.exec(tail)?.[0];
      // The address is announced before the connection that makes it work.
      if (!address || !/Registered tunnel connection/.test(tail) || turn !== this.#turn) return;
      clearTimeout(late);
      this.#tries = 0;
      this.#set({ status: 'on', address });
    });
    const gone = (why) => {
      clearTimeout(late);
      if (this.#child !== child || turn !== this.#turn) return;
      this.#child = null;
      this.#log(`tunnel closed: ${why}`);
      this.#set({ status: 'failed', address: '' });
      this.#timer = setTimeout(() => {
        if (turn !== this.#turn) return;
        this.#set({ status: 'starting' });
        this.#open(port, turn);
      }, AGAIN_MS[Math.min(this.#tries++, AGAIN_MS.length - 1)]);
    };
    child.on('error', (e) => gone(e.message));
    child.on('exit', (code, signal) => gone(signal ?? code));
  }

  stop() {
    this.#turn++;
    clearTimeout(this.#timer);
    this.#child?.kill();
    this.#child = null;
    if (this.state.status !== 'off') this.#set({ status: 'off', address: '', percent: null });
  }
}
