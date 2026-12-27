// Desenha os ícones do aplicativo a partir de web/imagens/logo.svg. Rode depois de mudar o logotipo.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const { chromium } = createRequire(`${root}testes/package.json`)('playwright-core');
const svg = readFileSync(`${root}web/imagens/logo.svg`, 'utf8');
const browser = await chromium.launch({ executablePath: process.env.NAVEGADOR ?? '/usr/bin/brave-browser', headless: true });
const draw = async (size) => {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>*{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  const png = await page.screenshot({ omitBackground: true });
  await page.close();
  return png;
};
mkdirSync(`${root}app/icones`, { recursive: true });
writeFileSync(`${root}app/icones/icon.png`, await draw(512));
writeFileSync(`${root}web/imagens/icone-192.png`, await draw(192));
writeFileSync(`${root}web/imagens/icone-512.png`, await draw(512));

// Um .ico com os tamanhos que o Windows usa. Cada imagem dentro dele é um PNG.
const sizes = [16, 24, 32, 48, 64, 128, 256];
const images = [];
for (const s of sizes) images.push(await draw(s));
const head = Buffer.alloc(6 + 16 * sizes.length);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(sizes.length, 4);
let at = head.length;
images.forEach((img, i) => {
  const o = 6 + 16 * i;
  head.writeUInt8(sizes[i] % 256, o);
  head.writeUInt8(sizes[i] % 256, o + 1);
  head.writeUInt16LE(1, o + 4);
  head.writeUInt16LE(32, o + 6);
  head.writeUInt32LE(img.length, o + 8);
  head.writeUInt32LE(at, o + 12);
  at += img.length;
});
writeFileSync(`${root}app/icones/icon.ico`, Buffer.concat([head, ...images]));
if (process.argv.includes('--amostra')) {
  const page = await browser.newPage({ viewport: { width: 760, height: 300 } });
  const at = (s) => svg.replace('<svg ', `<svg width="${s}" height="${s}" `);
  await page.setContent(`<body style="margin:0;background:#101116;display:flex;gap:24px;align-items:center;padding:24px">${[256, 96, 48, 32, 24, 16].map(at).join('')}<div style="background:#eee;padding:16px">${at(48)}${at(16)}</div>`);
  await page.screenshot({ path: `${root}testes/registros/logo.png` });
}
await browser.close();
