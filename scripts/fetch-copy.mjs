// Downloads the encrypted copy of the groups, before an update of the server. If anything is wrong it exits with an
// error and leaves no file, so the update can stop there.
// Usage: node scripts/fetch-copy.mjs <output file> [key file]
// The key file comes from the panel. By default, docs/private/copy-key.json, outside Git.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const [out, from = 'docs/private/copy-key.json'] = process.argv.slice(2);

async function main() {
  if (!out) throw new Error('usage: node scripts/fetch-copy.mjs <output file> [key file]');
  let saved;
  try {
    saved = JSON.parse(readFileSync(from, 'utf8'));
  } catch (e) {
    // The message of JSON.parse may quote the file, which has the key.
    throw new Error(`cannot read the key file ${from} (${e.code ?? 'not a key file'})`);
  }
  const { address, key } = saved ?? {};
  if (typeof address !== 'string' || typeof key !== 'string') throw new Error(`${from} is not a key file`);
  const url = new URL('/api/copy', address);
  // The key never travels in the open, except on this computer.
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('the address has to start with https://');
  const r = await fetch(url, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key }), signal: AbortSignal.timeout(30_000) });
  const answer = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(answer.code === 'wrong_key' ? 'the server refused the key: make another one in the panel' : `the server answered ${r.status} ${String(answer.code ?? '').slice(0, 40)}`);
  const { file } = answer;
  let content;
  try {
    content = JSON.parse(file);
  } catch {
    // Falls into the error below.
  }
  if (content?.kind !== 'ghostseat-groups' || typeof content.data !== 'string' || Buffer.from(content.data, 'base64').length < 60) throw new Error('what came is not a copy of the groups');
  // Never over another copy.
  writeFileSync(out, file, { mode: 0o600, flag: 'wx' });
  if (readFileSync(out, 'utf8') !== file) throw new Error('the file on the disk is not what came');
  console.log(JSON.stringify({ file: resolve(out), bytes: Buffer.byteLength(file), sha256: createHash('sha256').update(file).digest('hex') }));
}

main().catch((e) => {
  console.error(`No copy: ${e.message}`);
  process.exitCode = 1;
});
