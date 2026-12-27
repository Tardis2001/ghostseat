// Draws every icon and the cover from the art in brand/. Run it when the art changes:
//   node scripts/icons.mjs [--sample]
// Up to 32 px the whole drawing turns into a blur, so those sizes use brand/icon-small.svg.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const { chromium } = createRequire(`${root}tests/package.json`)('playwright-core');
const url = (file, type) => `data:${type};base64,${readFileSync(`${root}brand/${file}`).toString('base64')}`;
const BIG = url('icon.png', 'image/png');
const SMALL = url('icon-small.svg', 'image/svg+xml');
const browser = await chromium.launch({ executablePath: process.env.TEST_BROWSER ?? '/usr/bin/brave-browser', headless: true });

async function paint(width, height, html, options) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(`<style>*{margin:0}img{display:block}</style>${html}`);
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
  const out = await page.screenshot(options);
  await page.close();
  return out;
}
const draw = (size, art = size > 32 ? BIG : SMALL) => paint(size, size, `<img src="${art}" width="${size}" height="${size}">`, { omitBackground: true });

mkdirSync(`${root}app/icons`, { recursive: true });
writeFileSync(`${root}app/icons/icon.png`, await draw(512));
for (const s of [192, 512]) writeFileSync(`${root}web/images/icon-${s}.png`, await draw(s));
copyFileSync(`${root}brand/icon-small.svg`, `${root}web/images/favicon.svg`);

// The server app is the same ghost with a server in the corner. In the tray there is only room for the ghost.
const SERVER = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="8" x="2" y="2" rx="2"/><rect width="20" height="8" x="2" y="14" rx="2"/><path d="M6 6h.01M6 18h.01"/></svg>';
const drawServer = (size) => {
  const badge = Math.round(size * 0.44);
  return paint(size, size, `<div style="position:relative;width:${size}px;height:${size}px"><img src="${size > 32 ? BIG : SMALL}" width="${size}" height="${size}"><div style="position:absolute;right:0;bottom:0;width:${badge}px;height:${badge}px;border-radius:26%;background:#6a58ee;padding:${Math.round(badge * 0.18)}px;box-sizing:border-box">${SERVER}</div></div>`, { omitBackground: true });
};
writeFileSync(`${root}web/images/tray.png`, await draw(32));
mkdirSync(`${root}host/icons`, { recursive: true });
writeFileSync(`${root}host/icons/icon.png`, await drawServer(512));
for (const [folder, paintSize] of [['icons', (s) => draw(s)], ['icons-server', drawServer]]) {
  mkdirSync(`${root}packaging/flatpak/${folder}`, { recursive: true });
  for (const s of [16, 24, 32, 48, 64, 128, 256, 512]) writeFileSync(`${root}packaging/flatpak/${folder}/${s}.png`, await paintSize(s));
}

/** An .ico with the sizes Windows uses. Each image inside is a PNG. */
async function ico(paintSize) {
  const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
  const images = [];
  for (const s of sizes) images.push(await paintSize(s));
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
  return Buffer.concat([head, ...images]);
}
writeFileSync(`${root}app/icons/icon.ico`, await ico((s) => draw(s)));
writeFileSync(`${root}host/icons/icon.ico`, await ico(drawServer));

// The cover of the README, and the same picture for GitHub's social preview (1280x640, under 1 MB).
writeFileSync(`${root}brand/cover.jpg`, await paint(1280, 640, `<img src="${url('source/cover.jpg', 'image/jpeg')}" width="1280" height="640">`, { type: 'jpeg', quality: 90 }));

if (process.argv.includes('--sample')) {
  const row = (art) => [128, 64, 48, 40, 32, 24, 20, 16].map((s) => `<img src="${art}" width="${s}" height="${s}">`).join('');
  const side = (bg) => `<div style="background:${bg};padding:16px;display:grid;gap:16px">${[BIG, SMALL].map((a) => `<div style="display:flex;gap:16px;align-items:center">${row(a)}</div>`).join('')}</div>`;
  writeFileSync(`${root}tests/output/icons.png`, await paint(540, 700, side('#16181d') + side('#f3f3f3')));
}
await browser.close();
