// Writes the signed list of files the app checks before updating itself (app/updates.mjs).
// Usage: GHOSTSEAT_UPDATE_KEY=<private key, PEM> node packaging/sign-update.mjs <version> <dir with the files>
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BRAND, SERVER_APP } from '../web/js/brand.mjs';

const [version, dir] = process.argv.slice(2);
const describe = (name) => {
  const bytes = readFileSync(join(dir, name));
  return { name, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
};
const only = process.env.GHOSTSEAT_UPDATE_ONLY; // Tests sign one system at a time.
const ALL = {
  win32: `${BRAND.name}-Setup.exe`, linux: `${BRAND.name}-Linux.AppImage`,
  'server-win32': `${SERVER_APP.file}-Setup.exe`, 'server-linux': `${SERVER_APP.file}-Linux.AppImage`, server: `${SERVER_APP.file}.tar.gz`,
};
const files = Object.fromEntries(Object.entries(ALL).filter(([k]) => !only || k === only).map(([k, name]) => [k, describe(name)]));
const list = Buffer.from(`${JSON.stringify({ version: version.replace(/^v/, ''), files }, null, 1)}\n`);
writeFileSync(join(dir, 'update.json'), list);
writeFileSync(join(dir, 'update.json.sig'), sign(null, list, createPrivateKey(process.env.GHOSTSEAT_UPDATE_KEY)).toString('base64'));
console.log(list.toString());
