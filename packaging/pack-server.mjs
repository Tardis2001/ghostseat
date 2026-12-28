// Packs the server that runs without a screen: Ghostseat-Server.tar.gz, with nothing to install besides Node.js.
// Usage: node packaging/pack-server.mjs <version> <output folder>
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRAND, SERVER_APP } from '../web/js/brand.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const [version, out] = process.argv.slice(2);
if (!version || !out) throw new Error('usage: node packaging/pack-server.mjs <version> <output folder>');
const tmp = mkdtempSync(join(tmpdir(), 'ghostseat-pack-'));
const dir = join(tmp, SERVER_APP.slug);
const copy = (from, to = from) => cpSync(join(root, from), join(dir, to), { recursive: true });
mkdirSync(dir);
for (const f of ['web', 'server/index.mjs', 'server/src', 'scripts/admin-key.mjs', 'LICENSE', '.env.example']) copy(f);
copy('server/launch.mjs', 'launch.mjs');
copy('app/updates.mjs', 'updates.mjs');
copy('app/update-key.pub', 'update-key.pub');
// Its links lead to the other guides, which are not in the package.
writeFileSync(join(dir, 'README.md'), readFileSync(join(root, 'docs/hosting.md'), 'utf8').replace(/\]\((?!https?:|#)(\.\.\/)?/g, (_all, up) => `](${BRAND.repo}/blob/main/${up ? '' : 'docs/'}`));
copy('packaging/vps/compose.yaml', 'compose.yaml');
copy('packaging/vps/Caddyfile', 'Caddyfile');
const { name, license, type, engines } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
writeFileSync(join(dir, 'package.json'), `${JSON.stringify({ name: `${name}-server`, version: version.replace(/^v/, ''), private: true, license, type, engines, scripts: { start: 'node server/index.mjs' } }, null, 2)}\n`);
mkdirSync(out, { recursive: true });
execFileSync('tar', ['-czf', join(resolve(out), `${SERVER_APP.file}.tar.gz`), '-C', tmp, SERVER_APP.slug]);
rmSync(tmp, { recursive: true });
