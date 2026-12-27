// Puts next to the engine only the GStreamer parts it uses, so the installer depends on nothing from the
// system. Usage: node scripts/bundle-gstreamer.mjs <GStreamer folder> <output folder>
//   Windows: the folder where GStreamer was installed (it has bin/ and lib/gstreamer-1.0/)
//   Linux:   the folder of the libraries (/usr/lib/x86_64-linux-gnu)
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const [from, out] = process.argv.slice(2);
const windows = process.platform === 'win32';

const COMMON = ['coreelements', 'app', 'videoconvertscale', 'videorate', 'videotestsrc', 'compositor', 'videoparsersbad', 'proxy', 'audioconvert', 'audioresample', 'audiomixer', 'audiotestsrc', 'opus', 'x264', 'openh264', 'nvcodec'];
const PLUGINS = [...COMMON, ...(windows ? ['d3d11', 'amfcodec', 'qsv', 'mediafoundation'] : ['opengl', 'va', 'rawparse', 'pipewire'])];

/**
 * What is left to the system on Linux: the system itself, the graphics card and PipeWire. A copy of ours would fight
 * with the driver or with the sound server of the person's computer.
 */
const SYSTEM = /^(?:ld-linux|libc\.so|libm\.so|libdl|libpthread|librt|libresolv|libutil|libstdc\+\+|libgcc_s|libGL|libEGL|libOpenGL|libgbm|libdrm|libva|libwayland|libX|libxcb|libxkb|libpipewire|libspa|libasound|libudev|libgudev|libsystemd|libcap|libselinux|libmount|libblkid|libdbus|libpciaccess)/;

const root = windows ? join(from, 'lib', 'gstreamer-1.0') : join(from, 'gstreamer-1.0');
const pluginFile = (n) => join(root, windows ? `gst${n}.dll` : `libgst${n}.so`);
const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 26 });

/** The libraries a file depends on, only the ones we take along. */
function needs(file) {
  if (windows) {
    return [...run('objdump', '-p', file).matchAll(/DLL Name: (\S+)/g)].map((m) => join(from, 'bin', m[1])).filter(existsSync);
  }
  // ldd already returns the whole list, with the path of each one.
  return [...run('ldd', file).matchAll(/=> (\/\S+)/g)].map((m) => m[1]).filter((f) => !SYSTEM.test(basename(f)));
}

const engine = join(out, `ghostseat-motor${windows ? '.exe' : ''}`);
const missing = PLUGINS.filter((n) => !existsSync(pluginFile(n)));
if (missing.length) {
  console.error('faltam peças:', missing.join(', '));
  process.exit(1);
}
const plugins = PLUGINS.map(pluginFile);
const libs = new Map();
const queue = [engine, ...plugins];
while (queue.length) {
  for (const lib of needs(queue.pop())) {
    const name = basename(lib);
    if (libs.has(name.toLowerCase())) continue;
    libs.set(name.toLowerCase(), lib);
    if (windows) queue.push(lib);
  }
}

const put = (file, dir, name = basename(file)) => {
  mkdirSync(dir, { recursive: true });
  copyFileSync(realpathSync(file), join(dir, name));
  if (!windows) chmodSync(join(dir, name), 0o755);
};
const pluginDir = join(out, 'gstreamer-1.0');
for (const p of plugins) put(p, pluginDir);
// On Windows the libraries have to be next to the program. On Linux, in a folder that is only used when the system
// does not have GStreamer (app/engine.mjs).
for (const [, lib] of libs) put(lib, windows ? out : join(out, 'lib'));

// The licenses of the parts that go along.
const licenses = windows ? join(from, 'share', 'licenses') : '/usr/share/doc';
const notes = [
  'Peças do GStreamer (https://gstreamer.freedesktop.org) que acompanham o Ghostseat.',
  'GStreamer e GLib: LGPL-2.1 ou mais nova. x264: GPL-2.0 ou mais nova. OpenH264: BSD-2-Clause. Opus: BSD-3-Clause.',
  'O código-fonte de cada uma está nos endereços oficiais dos projetos, na mesma versão daqui.',
  '',
  'Extras do GStreamer:',
  ...plugins.map((p) => `  ${basename(p)}`),
  '',
  'Bibliotecas:',
  ...[...libs.values()].map((l) => `  ${basename(l)}`).sort(),
];
writeFileSync(join(out, 'LICENCAS-DO-GSTREAMER.txt'), `${notes.join('\n')}\n`);
if (existsSync(licenses) && windows) {
  const texts = [];
  for (const d of readdirSync(licenses)) {
    const dir = join(licenses, d);
    if (statSync(dir).isDirectory() && /^(?:gst|glib|x264|openh264|opus|libffi|pcre2|proxy|zlib|orc|gettext|intl)/i.test(d)) for (const f of readdirSync(dir)) texts.push([d, join(dir, f)]);
  }
  for (const [d, f] of texts) put(f, join(out, 'licencas'), `${d}-${basename(f)}`);
}

const total = [...libs.values(), ...plugins].reduce((n, f) => n + statSync(realpathSync(f)).size, 0);
console.log(`${plugins.length} peças e ${libs.size} bibliotecas, ${Math.round(total / 1e6)} MB`);
