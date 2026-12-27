// How a copy of the app is installed: where its next version comes from, how it opens again, and whether it opens
// with the computer. The client (main.mjs) and the server app (host/main.mjs) use the same.
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileSource, flatpakSource, replaceFile } from './updates.mjs';

/** The system is shutting down: this is no time to install anything. */
let shutdown = false;
export const shuttingDown = () => (shutdown = true);

/**
 * Where updates come from, or null when this copy cannot update itself. `product` picks the files of this app in the
 * signed list: none for the client, 'server' for the server app.
 */
export function updateSource({ app, sandbox, host, brand, key, product = '' }) {
  // A copy under test only updates itself when the test says from where.
  const feed = process.env.GHOSTSEAT_UPDATE_FEED;
  if (!app.isPackaged || (process.env.GHOSTSEAT_PROFILE && !feed)) return null;
  if (sandbox) return flatpakSource({ host, sandbox });
  const appImage = process.platform === 'linux' && process.env.APPIMAGE;
  if (!appImage && process.platform !== 'win32') return null;
  const setup = (file, ...args) => spawn(file, ['--updated', '/S', ...args], { detached: true, stdio: 'ignore' }).unref();
  return fileSource({
    feed: feed || `${brand.repo}/releases/latest/download`,
    key: process.env.GHOSTSEAT_UPDATE_KEY || key,
    dir: join(app.getPath('userData'), 'updates'),
    platform: product ? `${product}-${process.platform}` : process.platform,
    version: () => app.getVersion(),
    ...(appImage
      ? { install: (file) => replaceFile(file, appImage), restart: () => (openAppImage(appImage), app.quit()) }
      : { restart: (file) => (setup(file, '--force-run'), app.exit(0)), quit: (file) => shutdown || setup(file) }),
  });
}

/**
 * Opens the new AppImage as soon as this copy closes. Not app.relaunch: Chromium starts programs without the
 * right to gain privileges, and then the AppImage cannot mount itself and hangs.
 */
function openAppImage(file) {
  const env = { ...process.env };
  for (const k of ['APPIMAGE', 'APPDIR', 'ARGV0', 'OWD']) delete env[k];
  const script = 'old=$1; shift; while kill -0 "$old" 2>/dev/null; do sleep 0.1; done; exec "$0" "$@"';
  spawn('sh', ['-c', script, file, String(process.pid), ...process.argv.slice(1)], { env, detached: true, stdio: 'ignore' }).unref();
}

/** Quotes a path for the Exec line of a .desktop file. */
export const quoted = (file) => `"${file.replace(/(["`$\\\\])/g, '\\\\$1')}"`;

/** Opens with the computer, without a window. */
export async function autostart({ app, on, name, sandbox, host }) {
  if (process.platform === 'win32') return app.setLoginItemSettings({ openAtLogin: on, args: ['--hidden'] });
  if (process.platform !== 'linux') return;
  const id = sandbox?.id ?? app.getName().toLowerCase().replace(/\s+/g, '-');
  const exec = sandbox ? `flatpak run ${sandbox.id} --hidden` : `${quoted(process.env.APPIMAGE || process.execPath)} --hidden`;
  const entry = `[Desktop Entry]\nType=Application\nName=${name}\nExec=${exec}\nTerminal=false\nX-GNOME-Autostart-enabled=true\n`;
  if (sandbox) {
    // The folder belongs to the desktop, outside the sandbox.
    const script = 'd="${XDG_CONFIG_HOME:-$HOME/.config}/autostart"; if [ -n "$1" ]; then mkdir -p "$d" && printf %s "$1" > "$d/$0.desktop"; else rm -f "$d/$0.desktop"; fi';
    await host.run('sh', ['-c', script, id, on ? entry : '']);
    return;
  }
  const file = join(process.env.XDG_CONFIG_HOME || join(app.getPath('home'), '.config'), 'autostart', `${id}.desktop`);
  if (!on) return rmSync(file, { force: true });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, entry);
}
