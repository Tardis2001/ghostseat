// The id the system itself gave to this installation, to recognise the same computer after a reinstall. It never
// leaves the computer: what goes out is a hash made for one server, which says nothing to any other.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

function systemId() {
  try {
    if (process.platform === 'win32') return /MachineGuid\s+REG_SZ\s+(\S+)/.exec(execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'], { encoding: 'utf8', windowsHide: true, timeout: 3000 }))?.[1] ?? '';
    return readFileSync('/etc/machine-id', 'utf8').trim();
  } catch {
    return '';
  }
}

let id = null;
/** 64 hexadecimal digits, or null when the system has no id: then a reinstall is a new person. */
export function deviceFor(server) {
  id ??= systemId();
  return id ? createHash('sha256').update(`ghostseat-device:${server}:${id}`).digest('hex') : null;
}
