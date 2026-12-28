// Looks for secrets and personal data before each commit and each push.
// The terms that are personal (names, for example) are in docs/private/terms.txt, outside Git.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 28 });

const RULES = [
  ['private key', /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/],
  ['AWS key', /\bAKIA[0-9A-Z]{16}\b/],
  ['API key', /\b(?:sk|pk|rk)[-_](?:live|test|ant|proj)[-_][A-Za-z0-9_-]{16,}\b/],
  ['password in a variable', /^\s*[A-Z_]*(?:SENHA|SEGREDO|PASSWORD|SECRET|TOKEN)[A-Z_]*=\S+/m], // english-ok
  ['personal e-mail', /\b[A-Za-z0-9._%+-]+@(?:gmail|hotmail|outlook|live|yahoo|icloud|proton|protonmail)\.[a-z.]+\b/i],
  ['personal folder', /(?:\/home\/|\/Users\/|C:\\Users\\)(?!usuario\b|user\b|runner\b|tester\b|node\b)[A-Za-z0-9._-]+/],
];

// Public or home network IPv4 addresses. Allowed: example, documentation and this computer.
const IP = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/g;
const FREE_IP = /^(?:0\.0\.0\.0|127\.|192\.0\.2\.|198\.51\.100\.|203\.0\.113\.|255\.|100\.64\.0\.0$)/;

const extras = existsSync('docs/private/terms.txt')
  ? readFileSync('docs/private/terms.txt', 'utf8').split('\n').map((l) => l.trim()).filter(Boolean)
  : [];

const SKIP = /^(?:LICENSE|engine\/go\.sum|.*package-lock\.json)$|\.(?:png|ico|icns|woff2|h264|opus|ogg)$/;

function look(name, text) {
  const found = [];
  for (const [o, re] of RULES) if (re.test(text)) found.push(o);
  for (const ip of text.match(IP) ?? []) {
    if (!FREE_IP.test(ip) && ip.split('.').every((n) => Number(n) < 256)) found.push('IP address');
  }
  const lower = text.toLowerCase();
  for (const t of extras) if (lower.includes(t.toLowerCase())) found.push('personal term');
  return [...new Set(found)].map((o) => `${name}: ${o}`);
}

const problems = [];
/** Commits of contributors who sign with an address of their own, accepted by the owner one by one. */
const ACCEPTED = new Set(['572839e2dee3c60c2765c395d7c5458f08101ae2']);

if (process.argv.includes('--history')) {
  // Everything ever recorded: deleting later does not take it out of the public history.
  const seen = new Set();
  for (const line of git('rev-list', '--objects', '--all').split('\n')) {
    const [id, ...rest] = line.split(' ');
    const name = rest.join(' ');
    if (!name || seen.has(id) || SKIP.test(name)) continue;
    seen.add(id);
    if (git('cat-file', '-t', id).trim() !== 'blob') continue;
    problems.push(...look(name, git('cat-file', 'blob', id)));
  }
  for (const line of git('log', '--all', '--format=%H %ae%n%H %ce').split('\n').filter(Boolean)) {
    const [commit, who] = line.split(' ');
    if (ACCEPTED.has(commit)) continue;
    if (!/@users\.noreply\.github\.com$|^noreply@github\.com$/.test(who)) problems.push('commit author with a personal e-mail');
  }
  problems.push(...look('commit messages', git('log', '--all', '--format=%B')));
} else {
  const names = git('diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z').split('\0').filter(Boolean);
  for (const n of names) if (!SKIP.test(n)) problems.push(...look(n, git('show', `:${n}`)));
}

if (problems.length) {
  console.error('Stopped: something here cannot go to a public repository.\n');
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
