// Gera os instaladores. O nome vem de web/js/brand.mjs.
import { BRAND } from '../web/js/brand.mjs';

const extra = (motor) => [
  { from: '../web', to: 'web' },
  { from: `../motor/bin/${motor}`, to: `motor/${motor}` },
  { from: 'servidor.json', to: 'servidor.json' },
  { from: '../LICENSE', to: 'LICENSE' },
  { from: '../CREDITOS.md', to: 'CREDITOS.md' },
  { from: '../motor/bin/LICENCAS-DO-MOTOR.txt', to: 'LICENCAS-DO-MOTOR.txt' },
];

export default {
  appId: 'io.github.wycktor-dev.ghostseat',
  productName: BRAND.name,
  directories: { output: 'dist' },
  files: ['main.mjs', 'preload.cjs', 'engine.mjs', 'usage.mjs', 'package.json'],
  electronLanguages: ['pt-BR', 'en-US'],
  protocols: [{ name: BRAND.name, schemes: [BRAND.scheme] }],
  publish: null,
  // Nomes fixos, sem a versão: o link de baixar nunca muda (web/js/brand.mjs).
  win: { icon: 'icones/icon.ico', target: [{ target: 'nsis', arch: ['x64'] }], extraResources: extra('ghostseat-motor.exe') },
  nsis: { oneClick: true, perMachine: false, artifactName: `${BRAND.name}-Setup.\${ext}`, shortcutName: BRAND.name },
  linux: { icon: 'icones/icon.png', target: [{ target: 'AppImage', arch: ['x64'] }], category: 'AudioVideo', executableName: BRAND.slug, syncDesktopName: true, extraResources: extra('ghostseat-motor') },
  appImage: { artifactName: `${BRAND.name}-Linux.\${ext}` },
};
