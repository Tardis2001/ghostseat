// Draws every icon and the cover from the art in brand/. Run it when the art changes:
//   node scripts/icons.mjs [--sample]
// Up to 32 px the whole drawing turns into a blur, so those sizes use brand/icon-small.svg.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const { chromium } = createRequire(`${root}testes/package.json`)('playwright-core');
const url = (file, type) => `data:${type};base64,${readFileSync(`${root}brand/${file}`).toString('base64')}`;
const BIG = url('icon.png', 'image/png');
const SMALL = url('icon-small.svg', 'image/svg+xml');
const browser = await chromium.launch({ executablePath: process.env.NAVEGADOR ?? '/usr/bin/brave-browser', headless: true });

async function paint(width, height, html, options) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(`<style>*{margin:0}img{display:block}</style>${html}`);
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
  const out = await page.screenshot(options);
  await page.close();
  return out;
}
const draw = (size, art = size > 32 ? BIG : SMALL) => paint(size, size, `<img src="${art}" width="${size}" height="${size}">`, { omitBackground: true });

mkdirSync(`${root}app/icones`, { recursive: true });
writeFileSync(`${root}app/icones/icon.png`, await draw(512));
for (const s of [192, 512]) writeFileSync(`${root}web/imagens/icone-${s}.png`, await draw(s));
copyFileSync(`${root}brand/icon-small.svg`, `${root}web/imagens/favicon.svg`);
for (const s of [16, 24, 32, 48, 64, 128, 256, 512]) {
  mkdirSync(`${root}packaging/flatpak/icons`, { recursive: true });
  writeFileSync(`${root}packaging/flatpak/icons/${s}.png`, await draw(s));
}

// An .ico with the sizes Windows uses. Each image inside is a PNG.
const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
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

// The cover of the README, and the same picture for GitHub's social preview (1280x640, under 1 MB).
writeFileSync(`${root}brand/cover.jpg`, await paint(1280, 640, `<img src="${url('source/cover.jpg', 'image/jpeg')}" width="1280" height="640">`, { type: 'jpeg', quality: 90 }));

if (process.argv.includes('--sample')) {
  const row = (art) => [128, 64, 48, 40, 32, 24, 20, 16].map((s) => `<img src="${art}" width="${s}" height="${s}">`).join('');
  const side = (bg) => `<div style="background:${bg};padding:16px;display:grid;gap:16px">${[BIG, SMALL].map((a) => `<div style="display:flex;gap:16px;align-items:center">${row(a)}</div>`).join('')}</div>`;
  writeFileSync(`${root}testes/registros/icons.png`, await paint(540, 700, side('#16181d') + side('#f3f3f3')));
}
await browser.close();
