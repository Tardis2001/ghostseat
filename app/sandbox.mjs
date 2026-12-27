// Running as a Flatpak, the interface lives in a sandbox and the engine runs outside it: the engine has to
// see which program each sound comes from and ask KWin where the windows are. Anywhere else, these
// functions change nothing.
import { execFile, spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Reads /.flatpak-info: [Instance] instance-id, app-path, app-commit... */
export function parseInfo(text) {
  const out = {};
  for (const line of text.split('\n')) {
    const at = line.indexOf('=');
    if (at > 0) out[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return out;
}

function open() {
  if (process.platform !== 'linux' || !process.env.FLATPAK_ID) return null;
  try {
    const info = parseInfo(readFileSync('/.flatpak-info', 'utf8'));
    return { id: process.env.FLATPAK_ID, instance: info['instance-id'], root: info['app-path'], commit: info['app-commit'], branch: info.branch };
  } catch {
    return null;
  }
}

/** `{ id, instance, root, commit, branch }`, or null outside a Flatpak. */
export const sandbox = open();

/** Where Chromium keeps what the pages save. */
const STORAGE = 'Local Storage';

/** Variables the engine reads. The rest of its environment is the one of the desktop session. */
const PASSED = /^(?:GHOSTSEAT_|LD_LIBRARY_PATH$|GST_)/;

export const host = {
  /** Where the rest of the system sees a file of the app. */
  path: (file) => (sandbox && file.startsWith('/app/') ? sandbox.root + file.slice(4) : file),

  /** [file, args, env] that run a program outside the sandbox. */
  command(file, args, env) {
    if (!sandbox) return [file, args, env];
    const vars = Object.entries(env).filter(([k, v]) => PASSED.test(k) && v !== undefined).map(([k, v]) => `--env=${k}=${v}`);
    return ['flatpak-spawn', ['--host', '--watch-bus', ...vars, host.path(file), ...args], process.env];
  },

  /** Runs a system command and resolves with its output, or rejects. */
  run: (file, args, { timeout = 60_000, signal } = {}) => new Promise((resolve, reject) => {
    const [f, a] = sandbox ? ['flatpak-spawn', ['--host', '--watch-bus', '--env=LC_ALL=C', file, ...args]] : [file, args];
    execFile(f, a, { timeout, signal, maxBuffer: 1 << 22 }, (error, stdout, stderr) => (error ? reject(Object.assign(error, { stderr })) : resolve(stdout)));
  }),

  /**
   * Starts a shell script that outlives the app. Resolves once it is really running: closing the app before
   * that would take it along with the sandbox. The messenger is then dropped, or the sandbox would stay open
   * for as long as the script runs.
   */
  start: (script, args, env = {}) => new Promise((resolve) => {
    const vars = Object.entries(env).map(([k, v]) => `--env=${k}=${v}`);
    const child = spawn('flatpak-spawn', ['--host', ...vars, 'sh', '-c', `echo; exec > /dev/null 2>&1; ${script}`, ...args], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const done = () => (child.kill('SIGKILL'), resolve());
    child.stdout.once('data', done);
    child.once('error', resolve);
    setTimeout(done, 5000);
  }),
};

/**
 * First run of the Flatpak for someone who used the AppImage: brings the settings along and takes the old
 * entry out of the menu, so the menu only opens the copy that updates itself. The AppImage stays where it is.
 */
export function adoptAppImage({ name, slug, scheme, to }) {
  if (existsSync(join(to, STORAGE))) return;
  // Only an entry written by our AppImage (main.mjs, registerAppImage).
  const script = `from="\${XDG_CONFIG_HOME:-$HOME/.config}/$0/$5"
[ -d "$from" ] && mkdir -p "$4" && cp -r "$from" "$4/" && rm -f "$4/$5/leveldb/LOCK"
f="\${XDG_DATA_HOME:-$HOME/.local/share}/applications/$1.desktop"
grep -q "^StartupWMClass=$1$" "$f" 2>/dev/null && grep -q "^Exec=.*AppImage" "$f" && rm -f "$f"
xdg-mime default "$2.desktop" "x-scheme-handler/$3"`;
  // Before the window opens the storage, so it has to wait. It happens once.
  const r = spawnSync('flatpak-spawn', ['--host', 'sh', '-c', script, name, slug, sandbox.id, scheme, to, STORAGE], { timeout: 10_000 });
  if (r.error) console.error('settings from the AppImage:', r.error.message);
}
