// Creates the key of the owner's page (how many rooms and people right now). Usage: node scripts/admin-key.mjs https://address
// The link with the key goes to docs/privado/, outside Git. The server only gets a digest of it, which does not
// allow finding out the key.
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';

const file = 'docs/privado/painel.txt';
const base = (process.argv[2] ?? '').replace(/\/$/, '');
if (!/^https?:\/\//.test(base)) throw new Error('diga o endereço do servidor, com https://');
if (existsSync(file) && !process.argv.includes('--trocar')) throw new Error(`já existe uma chave em ${file}; para trocar, use --trocar`);
const key = randomBytes(32).toString('base64url');
mkdirSync('docs/privado', { recursive: true });
writeFileSync(file, `Abra este link para ver quantas salas e pessoas há agora. Quem tiver o link também vê.\n\n${base}/painel#${key}\n`, { mode: 0o600 });
console.log(`Link guardado em ${file}. No servidor, defina:\nGHOSTSEAT_PAINEL=${createHash('sha256').update(key).digest('hex')}`);
