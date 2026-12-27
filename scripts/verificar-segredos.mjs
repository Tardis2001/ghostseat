// Looks for secrets and personal data before each commit and each push.
// The terms that are personal (names, for example) are in docs/privado/termos.txt, outside Git.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 28 });

const REGRAS = [
  ['chave privada', /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/],
  ['token do GitHub', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/],
  ['chave da AWS', /\bAKIA[0-9A-Z]{16}\b/],
  ['chave de API', /\b(?:sk|pk|rk)[-_](?:live|test|ant|proj)[-_][A-Za-z0-9_-]{16,}\b/],
  ['senha em variável', /^\s*[A-Z_]*(?:SENHA|SEGREDO|PASSWORD|SECRET|TOKEN)[A-Z_]*=\S+/m],
  ['e-mail pessoal', /\b[A-Za-z0-9._%+-]+@(?:gmail|hotmail|outlook|live|yahoo|icloud|proton|protonmail)\.[a-z.]+\b/i],
  ['pasta pessoal', /(?:\/home\/|\/Users\/|C:\\Users\\)(?!usuario\b|user\b|runner\b)[A-Za-z0-9._-]+/],
];

// Public or home network IPv4 addresses. Allowed: example, documentation and this computer.
const IP = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/g;
const IP_LIVRE = /^(?:0\.0\.0\.0|127\.|192\.0\.2\.|198\.51\.100\.|203\.0\.113\.|255\.|100\.64\.0\.0$)/;

const extras = existsSync('docs/privado/termos.txt')
  ? readFileSync('docs/privado/termos.txt', 'utf8').split('\n').map((l) => l.trim()).filter(Boolean)
  : [];

const IGNORAR = /^(?:LICENSE|motor\/go\.sum|.*package-lock\.json)$|\.(?:png|ico|icns|woff2|h264|opus|ogg)$/;

function olhar(nome, texto) {
  const achados = [];
  for (const [o, re] of REGRAS) if (re.test(texto)) achados.push(o);
  for (const ip of texto.match(IP) ?? []) {
    if (!IP_LIVRE.test(ip) && ip.split('.').every((n) => Number(n) < 256)) achados.push('endereço IP');
  }
  const baixo = texto.toLowerCase();
  for (const t of extras) if (baixo.includes(t.toLowerCase())) achados.push('termo pessoal');
  return [...new Set(achados)].map((o) => `${nome}: ${o}`);
}

const problemas = [];
if (process.argv.includes('--historico')) {
  // Everything ever recorded: deleting later does not take it out of the public history.
  const vistos = new Set();
  for (const linha of git('rev-list', '--objects', '--all').split('\n')) {
    const [id, ...resto] = linha.split(' ');
    const nome = resto.join(' ');
    if (!nome || vistos.has(id) || IGNORAR.test(nome)) continue;
    vistos.add(id);
    if (git('cat-file', '-t', id).trim() !== 'blob') continue;
    problemas.push(...olhar(nome, git('cat-file', 'blob', id)));
  }
  for (const quem of new Set(git('log', '--all', '--format=%ae%n%ce').split('\n').filter(Boolean))) {
    if (!/@users\.noreply\.github\.com$|^noreply@github\.com$/.test(quem)) problemas.push('autor de commit com e-mail pessoal');
  }
  problemas.push(...olhar('mensagens de commit', git('log', '--all', '--format=%B')));
} else {
  const nomes = git('diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z').split('\0').filter(Boolean);
  for (const n of nomes) if (!IGNORAR.test(n)) problemas.push(...olhar(n, git('show', `:${n}`)));
}

if (problemas.length) {
  console.error('Parei: há algo que não pode ir para um repositório público.\n');
  for (const p of problemas) console.error(`  - ${p}`);
  process.exit(1);
}
