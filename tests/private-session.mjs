// Runs a test again inside its own desktop session: private D-Bus and private sound server, with no real
// device. What the person is listening to never enters the test, and the test makes no noise. With `kde`, there
// is also a KDE desktop on a screen nobody sees, for programs that open windows by themselves.
import './tmp.mjs';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const INSIDE = 'GHOSTSEAT_PRIVATE_SESSION';
const NEEDS = ['dbus-run-session', 'pipewire', 'wireplumber', 'pipewire-pulse', 'pactl'];

/** Call it first. Outside, it runs `url` in the session and exits with its result. Inside, it returns. */
export function privateSession(url, { kde = false, timeout = 150_000 } = {}) {
  if (process.env[INSIDE]) return;
  if (process.platform !== 'linux' || [...NEEDS, ...(kde ? ['kwin_wayland', 'gdbus'] : [])].some((c) => spawnSync('sh', ['-c', `command -v ${c}`]).status !== 0)) {
    console.log('no PipeWire or KDE here: test skipped');
    process.exit(0);
  }
  const run = mkdtempSync(join(tmpdir(), 'ghostseat-session-'));
  const conf = join(run, 'config', 'wireplumber', 'wireplumber.conf.d');
  mkdirSync(conf, { recursive: true });
  for (const d of ['state', 'data', 'home']) mkdirSync(join(run, d));
  writeFileSync(join(conf, 'no-devices.conf'), `wireplumber.profiles = { main = { ${['alsa', 'alsa-midi', 'bluez', 'bluez-midi', 'v4l2', 'libcamera'].map((m) => `monitor.${m} = disabled`).join('\n')} } }\n`);
  const env = { ...process.env, [INSIDE]: '1', XDG_RUNTIME_DIR: run, XDG_CONFIG_HOME: join(run, 'config'), XDG_STATE_HOME: join(run, 'state'), XDG_DATA_HOME: join(run, 'data') };
  if (kde) Object.assign(env, { HOME: join(run, 'home'), OZONE: 'wayland', XDG_CURRENT_DESKTOP: 'KDE', XDG_SESSION_TYPE: 'wayland', KWIN_WAYLAND_NO_PERMISSION_CHECKS: '1', KWIN_SCREENSHOT_NO_PERMISSION_CHECKS: '1' });
  for (const k of ['DISPLAY', 'WAYLAND_DISPLAY', 'PIPEWIRE_REMOTE', 'PULSE_SERVER']) delete env[k];
  if (kde) env.WAYLAND_DISPLAY = 'ghostseat-0';
  const desktop = kde ? 'env -u WAYLAND_DISPLAY kwin_wayland --virtual --width 1920 --height 1080 --socket ghostseat-0 --no-lockscreen --no-global-shortcuts & k=$!\nfor i in $(seq 40); do [ -S "$XDG_RUNTIME_DIR/ghostseat-0" ] && break; sleep 0.25; done' : 'k=';
  const script = `${desktop}
pipewire & a=$!; sleep 0.5; wireplumber & b=$!; pipewire-pulse & c=$!
for i in $(seq 40); do pactl info > /dev/null 2>&1 && break; sleep 0.25; done
"$0" "$1"; r=$?; kill $c $b $a $k; fusermount3 -uz "$XDG_RUNTIME_DIR/doc" 2>/dev/null; exit $r`;
  const r = spawnSync('dbus-run-session', ['--', 'bash', '-c', script, process.execPath, fileURLToPath(url)], { env, stdio: ['ignore', 'inherit', process.env.GHOSTSEAT_DEBUG || process.env.CI ? 'inherit' : 'ignore'], timeout });
  spawnSync('sleep', ['1']); // The session services are still closing.
  rmSync(run, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  process.exit(r.status ?? 1);
}
