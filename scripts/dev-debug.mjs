// Development launcher: checks the tools, prepares .env, builds the engine, starts the signaling server and the app.
// Run it from the project root: node scripts/dev-debug.mjs
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const win = process.platform === 'win32';
const log = (msg) => console.log(`[dev] ${msg}`);
const fail = (msg) => {
  console.error(`[dev] ERRO: ${msg}`);
  process.exit(1);
};

// Runs a command and waits for it. Returns true when it exits with 0.
function run(cmd, args, cwd, shell = false) {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell });
  return r.status === 0;
}

// Runs a command and returns its first line of output, or null when it is missing.
function probe(cmd, args, shell = false) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', shell });
  return r.status === 0 ? r.stdout.trim().split(/\r?\n/)[0] : null;
}

// Reads KEY=VALUE lines. Empty values are skipped, so the defaults of the server still apply.
function parseEnv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && m[2] !== '') out[m[1]] = m[2];
  }
  return out;
}

async function waitForServer(url, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      await fetch(url);
      return true;
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  return false;
}

// 1. Tools
log('Checando ferramentas');
const major = Number(process.versions.node.split('.')[0]);
if (major < 20) fail(`Node.js ${process.versions.node} é antigo. Precisa de 20 ou superior (o README pede 24).`);
log(`Node.js ${process.versions.node}`);

if (!probe('npm', ['--version'], win)) fail('npm não encontrado.');

const goVersion = probe('go', ['version']);
if (goVersion) log(goVersion);
else log('AVISO: Go não encontrado. O engine não será compilado: o app abre, mas não transmite.');

// The screen capture needs cgo, and cgo needs a C compiler. Without them the engine builds, but it cannot capture.
const cgoOn = goVersion ? probe('go', ['env', 'CGO_ENABLED']) === '1' : false;
const gccVersion = probe('gcc', ['--version']);
const pkgConfig = gccVersion ? probe('pkg-config', ['--modversion', 'gstreamer-1.0']) : null;
if (goVersion) {
  if (!gccVersion) log('AVISO: gcc não encontrado. Sem ele o cgo fica desligado e a captura de tela não funciona.');
  if (gccVersion && !pkgConfig) log('AVISO: GStreamer não encontrado pelo pkg-config. Sem ele a captura de tela não funciona.');
  log(`cgo: ${cgoOn ? 'ligado' : 'desligado'}`);
}

// 2. .env
const envFile = join(root, '.env');
if (!existsSync(envFile)) {
  copyFileSync(join(root, '.env.example'), envFile);
  log('.env criado a partir do .env.example');
}
const env = { ...process.env, ...parseEnv(readFileSync(envFile, 'utf8')) };

// 3. Dependencies of the app
const appDir = join(root, 'app');
if (!existsSync(join(appDir, 'node_modules'))) {
  log('Instalando dependências do app (npm install)');
  if (!run('npm', ['install'], appDir, win)) fail('npm install falhou em app/.');
}

// 4. Engine
const engineDir = join(root, 'engine');
const engineBin = join(engineDir, 'bin', `ghostseat-engine${win ? '.exe' : ''}`);
if (goVersion) {
  mkdirSync(join(engineDir, 'bin'), { recursive: true });
  log('Compilando o engine');
  if (!run('go', ['build', '-o', engineBin, './cmd/engine'], engineDir)) {
    log('AVISO: falha ao compilar o engine. O app abre, mas não transmite.');
  } else if (!cgoOn) {
    log('AVISO: o engine foi compilado com cgo desligado. Ele vai responder "capture not available": nenhuma captura de tela neste build.');
  }
}

// 5. Signaling server
const port = env.PORT || '7800';
const serverUrl = `http://localhost:${port}`;
log(`Subindo o servidor em ${serverUrl}`);
const server = spawn(process.execPath, ['server/index.mjs'], { cwd: root, env, stdio: 'inherit' });

let closing = false;
function shutdown() {
  if (closing) return;
  closing = true;
  if (server.exitCode === null) server.kill();
}

server.on('exit', (code) => {
  if (closing) return;
  log(`Servidor parou (código ${code}). Fechando o app.`);
  shutdown();
  process.exit(code ?? 1);
});

process.on('SIGINT', () => {
  log('Encerrando.');
  shutdown();
  process.exit(0);
});

if (!(await waitForServer(serverUrl))) {
  shutdown();
  fail(`o servidor não respondeu em ${serverUrl} em 15 segundos.`);
}
log('Servidor pronto');

// 6. App. The Electron binary is found through the package, so paths with spaces work on Windows.
const electron = createRequire(join(appDir, 'package.json'))('electron');
log('Abrindo o app');
const app = spawn(electron, ['.'], {
  cwd: appDir,
  env: { ...env, GHOSTSEAT_SERVER: serverUrl },
  stdio: 'inherit',
});

app.on('exit', (code) => {
  log('App fechado.');
  shutdown();
  process.exit(code ?? 0);
});
