// Builds the installers of the server app. Runs from app/, which has the tools:
//   cd app && npm run server-installer -- --linux
// Without the engine: it only introduces people, and never touches video.
import { SERVER_APP } from '../web/js/brand.mjs';

const extra = [
  { from: '../web', to: 'web' },
  { from: '../server', to: 'server', filter: ['src/**'] },
  // Not "app": that is where Electron looks for the program itself.
  { from: '../app', to: 'shared', filter: ['install.mjs', 'updates.mjs', 'sandbox.mjs', 'update-key.pub'] },
  { from: '../LICENSE', to: 'LICENSE' },
  { from: '../CREDITS.md', to: 'CREDITS.md' },
];

export default {
  appId: 'io.github.wycktor-dev.ghostseat-server',
  productName: SERVER_APP.name,
  electronVersion: '45.8.2',
  directories: { app: '../host', output: 'dist-server' },
  files: ['main.mjs', 'preload.cjs', 'local.mjs', 'tunnel.mjs', 'package.json'],
  electronLanguages: ['pt-BR', 'en-US'],
  publish: null,
  win: { icon: '../host/icons/icon.ico', target: [{ target: 'nsis', arch: ['x64'] }], extraResources: extra },
  nsis: { oneClick: true, perMachine: false, artifactName: `${SERVER_APP.file}-Setup.\${ext}`, shortcutName: SERVER_APP.name },
  linux: { icon: '../host/icons/icon.png', target: [{ target: 'AppImage', arch: ['x64'] }], category: 'Network', executableName: SERVER_APP.slug, syncDesktopName: true, extraResources: extra },
  appImage: { artifactName: `${SERVER_APP.file}-Linux.\${ext}` },
};
