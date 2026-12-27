// Creates the key that lets the owner choose the first password of the panel (server/src/admin.mjs). After that it is
// good for nothing. Without this, the server prints a key of its own when it starts. Usage: node scripts/admin-key.mjs https://address
// The link with the key goes to docs/private/, outside Git. The server only gets a digest of it, which does not
// allow finding out the key.
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';

const file = 'docs/private/admin.txt';
const base = (process.argv[2] ?? '').replace(/\/$/, '');
if (!/^https?:\/\//.test(base)) throw new Error('give the address of the server, with https://');
if (existsSync(file) && !process.argv.includes('--replace')) throw new Error(`there is already a key in ${file}. To replace it, use --replace`);
const key = randomBytes(32).toString('base64url');
mkdirSync('docs/private', { recursive: true });
writeFileSync(file, `Open this link to choose the password of the panel. It works only once.\n\n${base}/admin#${key}\n`, { mode: 0o600 });
console.log(`Link saved in ${file}. On the server, set:\nGHOSTSEAT_ADMIN_KEY=${createHash('sha256').update(key).digest('hex')}`);
