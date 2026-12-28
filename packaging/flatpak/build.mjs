// Packs the unpacked Linux build into a signed Flatpak repository, with the file people install from.
// Usage: node packaging/flatpak/build.mjs --app app/dist/linux-unpacked --site <dir> --url https://... --version 1.2.3 [--gpg-home <dir>] [--product server]
//
// <dir>/flatpak is the repository and <dir>/ghostseat.flatpakref the file to install. Each release makes a new
// repository with one version: Flatpak still downloads only the files that changed.
// Only the plain `flatpak` command is needed: no flatpak-builder and no SDK.
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { BRAND, SERVER_APP } from '../../web/js/brand.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const RUNTIME = '26.08';
const { values: opt } = parseArgs({ options: { app: { type: 'string' }, site: { type: 'string' }, url: { type: 'string' }, version: { type: 'string' }, 'gpg-home': { type: 'string' }, product: { type: 'string' } } });
if (!opt.app || !opt.site || !opt.url || !opt.version) throw new Error('missing --app, --site, --url or --version');

const server = opt.product === 'server';
const { name: NAME, slug: SLUG, flatpak: ID } = server ? SERVER_APP : BRAND;
// In English and, for whoever has the system in it, Portuguese.
const [ABOUT, ABOUT_PT] = server
  ? [['Room server for Ghostseat', 'Hosts Ghostseat rooms on this computer, with a panel to choose who gets in. The video does not go through the server.'],
    ['Servidor de salas do Ghostseat', 'Hospeda as salas do Ghostseat neste computador, com um painel para controlar quem entra. O vídeo não passa pelo servidor.']] // english-ok
  : [['Screen sharing between friends', 'Screen sharing straight between friends, without the video going through a server.'],
    ['Transmissão de tela entre amigos', 'Transmissão de tela direta entre amigos, sem o vídeo passar por um servidor.']]; // english-ok
const run = (...args) => execFileSync('flatpak', args, { stdio: 'inherit' });
const repo = join(opt.site, 'flatpak');
const gpg = (...args) => execFileSync('gpg', ['--homedir', opt['gpg-home'], '--batch', ...args]);
const key = opt['gpg-home'] && /^fpr:+([0-9A-F]+):/m.exec(gpg('--list-secret-keys', '--with-colons').toString())[1];
const sign = key ? [`--gpg-sign=${key}`, `--gpg-homedir=${opt['gpg-home']}`] : [];
mkdirSync(opt.site, { recursive: true });

const dir = mkdtempSync(join(tmpdir(), 'ghostseat-flatpak-'));
try {
  // Nothing is compiled here, so the runtime stands in for the SDK, which is a 660 MB download.
  run('build-init', '--base=org.electronjs.Electron2.BaseApp', `--base-version=${RUNTIME}`, dir, ID, 'org.freedesktop.Platform', 'org.freedesktop.Platform', RUNTIME);
  const files = join(dir, 'files');
  cpSync(opt.app, join(files, SLUG), { recursive: true });

  const fill = (name) => readFileSync(join(here, name), 'utf8').replaceAll('@ID@', ID).replaceAll('@NAME@', NAME).replaceAll('@SLUG@', SLUG).replaceAll('@SUMMARY@', ABOUT[0]).replaceAll('@ABOUT@', ABOUT[1]).replaceAll('@SUMMARY_PT@', ABOUT_PT[0]).replaceAll('@ABOUT_PT@', ABOUT_PT[1]).replaceAll('@SCHEME@', BRAND.scheme).replaceAll('@REPO@', BRAND.repo).replaceAll('@VERSION@', opt.version).replaceAll('@DATE@', new Date().toISOString().slice(0, 10));
  mkdirSync(join(files, 'bin'), { recursive: true });
  writeFileSync(join(files, 'bin', SLUG), fill('launch.sh'));
  chmodSync(join(files, 'bin', SLUG), 0o755);

  const put = (path, text) => {
    mkdirSync(dirname(join(files, path)), { recursive: true });
    writeFileSync(join(files, path), text);
  };
  put(`share/applications/${ID}.desktop`, server ? fill('app.desktop').replace(' %u', '').replace(/^MimeType=.*\n/m, '').replace('AudioVideo;', '') : fill('app.desktop'));
  const about = fill('app.metainfo.xml');
  put(`share/metainfo/${ID}.metainfo.xml`, about);
  // The same, in the shape app stores and `flatpak info` read the version from.
  put(`share/app-info/xmls/${ID}.xml.gz`, gzipSync(about.replace('<component ', '<components version="0.16" origin="flatpak">\n<component ').concat('</components>\n')));
  for (const size of [16, 24, 32, 48, 64, 128, 256, 512]) {
    const to = join(files, 'share/icons/hicolor', `${size}x${size}`, 'apps');
    mkdirSync(to, { recursive: true });
    cpSync(join(here, server ? 'icons-server' : 'icons', `${size}.png`), join(to, `${ID}.png`));
  }

  run('build-finish', dir, `--command=${SLUG}`,
    '--share=network', '--share=ipc', '--socket=wayland', '--socket=fallback-x11', '--socket=pulseaudio',
    server ? '--device=dri' : '--device=all', // Camera and graphics card.
    ...(server ? ['--talk-name=org.kde.StatusNotifierWatcher', '--talk-name=org.freedesktop.Notifications'] : []),
    // The capture engine runs outside the sandbox: it needs to see which program each sound comes from,
    // to keep Discord out, and to ask KWin where the windows are. The server app updates itself through it.
    '--talk-name=org.freedesktop.Flatpak');
  run('build-export', ...sign, '--update-appstream', repo, dir, 'stable');
  run('build-update-repo', ...sign, `--title=${BRAND.name}`, '--default-branch=stable', '--generate-static-deltas', repo);
  writeFileSync(join(opt.site, `${SLUG}.flatpakref`), `[Flatpak Ref]
Name=${ID}
Branch=stable
Title=${NAME}
Url=${opt.url}/flatpak
SuggestRemoteName=${BRAND.slug}
IsRuntime=false
${key ? `GPGKey=${gpg('--export', key).toString('base64')}\n` : ''}RuntimeRepo=https://dl.flathub.org/repo/flathub.flatpakrepo
`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
