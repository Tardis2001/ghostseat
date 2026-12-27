// Gathers the licenses of the engine's libraries into a file that goes with the installer.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const cwd = new URL('../motor/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const go = (...a) => execFileSync('go', a, { cwd, encoding: 'utf8', maxBuffer: 1 << 26 });
const used = new Set(go('list', '-deps', '-f', '{{with .Module}}{{if not .Main}}{{.Path}}@{{.Version}}|{{.Dir}}{{end}}{{end}}', './cmd/motor').split('\n').filter(Boolean));
const parts = ['Licenças das bibliotecas usadas pelo motor do Ghostseat\n'];
const goRoot = go('env', 'GOROOT').trim();
let missing = false;
const add = (name, dir) => {
  const files = readdirSync(dir).filter((f) => /^(licen[cs]e|copying|notice)/i.test(f) && statSync(join(dir, f)).isFile());
  if (!files.length) (missing = true), console.error('sem licença:', name);
  for (const f of files) parts.push(`${'='.repeat(70)}\n${name}\n${'='.repeat(70)}\n\n${readFileSync(join(dir, f), 'utf8').trim()}\n`);
};
for (const line of [...used].sort()) add(...line.split('|'));
// Fedora's package keeps Go's license outside its folder.
add('Go (biblioteca padrão)', existsSync(join(goRoot, 'LICENSE')) ? goRoot : '/usr/share/licenses/golang');
mkdirSync(join(cwd, 'bin'), { recursive: true });
writeFileSync(join(cwd, 'bin', 'LICENCAS-DO-MOTOR.txt'), parts.join('\n'));
console.log(`${used.size + 1} licenças`);
if (missing) process.exitCode = 1;
