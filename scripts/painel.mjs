// Cria a chave da página do dono (quantas salas e pessoas agora). Uso: node scripts/painel.mjs https://endereco
// O link com a chave fica em docs/privado/, fora do Git. Para o servidor vai só um resumo dela, que não
// permite descobrir a chave.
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
