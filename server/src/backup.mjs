// The copy of the groups that the owner downloads from the panel. It has everything needed to go on in another
// server, so it is encrypted with a password before it leaves: without it, the file is of no use to anyone.
import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';
import { promisify } from 'node:util';
import { gunzipSync, gzipSync } from 'node:zlib';
import { RoomError } from './rooms.mjs';

const scryptAsync = promisify(scrypt);
const KIND = 'ghostseat-groups';
/** Fixed here, never read from the file: a file must not choose how much work the server does. */
const COST = { N: 1 << 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };
const MAX_PLAIN = 32 * 1024 * 1024;

const keyOf = (password, salt) => scryptAsync(String(password).slice(0, 200).normalize('NFC'), salt, 32, COST);
const head = (version) => Buffer.from(`${KIND}:${version}`);

export async function sealBackup(content, password) {
  const [salt, iv] = [randomBytes(16), randomBytes(12)];
  const c = createCipheriv('aes-256-gcm', await keyOf(password, salt), iv);
  c.setAAD(head(1));
  const body = Buffer.concat([c.update(gzipSync(JSON.stringify(content))), c.final()]);
  return `${JSON.stringify({ kind: KIND, version: 1, data: Buffer.concat([salt, iv, c.getAuthTag(), body]).toString('base64') }, null, 1)}\n`;
}

export async function openBackup(file, password) {
  let raw;
  try {
    const f = JSON.parse(file);
    if (f.kind !== KIND || f.version !== 1 || typeof f.data !== 'string') throw new Error('another kind of file');
    raw = Buffer.from(f.data, 'base64');
    if (raw.length < 60) throw new Error('cut short');
  } catch {
    throw new RoomError('backup_invalid');
  }
  const d = createDecipheriv('aes-256-gcm', await keyOf(password, raw.subarray(0, 16)), raw.subarray(16, 28));
  d.setAAD(head(1));
  d.setAuthTag(raw.subarray(28, 44));
  let plain;
  try {
    plain = Buffer.concat([d.update(raw.subarray(44)), d.final()]);
  } catch {
    // Another password, or a damaged file: there is no way to tell them apart.
    throw new RoomError('backup_password', 403);
  }
  try {
    return JSON.parse(gunzipSync(plain, { maxOutputLength: MAX_PLAIN }).toString('utf8'));
  } catch {
    throw new RoomError('backup_invalid');
  }
}
