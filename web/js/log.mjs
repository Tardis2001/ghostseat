// O registro do que aconteceu, para a pessoa copiar e mandar quando algo falha. Fica só na memória, tem
// tamanho máximo e nunca sai do computador sozinho. Antes de guardar, tira o que é pessoal.

const MAX_LINES = 400;
const MAX_CHARS = 300;
const lines = [];
const started = Date.now();
const secrets = new Set();

/** Nomes de pessoas da sala, senha e afins: nunca aparecem no registro. */
export function hide(...words) {
  for (const w of words) if (typeof w === 'string' && w.trim().length > 1) secrets.add(w.trim());
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function redact(text) {
  let s = String(text);
  // Do maior para o menor: um nome dentro de outro não deixa sobras.
  for (const w of [...secrets].sort((a, b) => b.length - a.length)) s = s.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escape(w)}(?![\\p{L}\\p{N}])`, 'giu'), '[nome]');
  return s
    .replace(/\b(?:https?|wss?|ghostseat|app):\/\/[^\s"')]+/gi, '[link]')
    .replace(/\b[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}\b/g, '[sala]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[e-mail]')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g, '[ip]')
    // IPv6 e endereço de placa. Uma hora como 03:12:45 tem só três partes e fica.
    .replace(/(?<![\w:])[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,}(?:%\w+)?(?!\w)/gi, (m) => (m.includes('::') || m.split(':').length >= 6 ? '[ip]' : m))
    .replace(/[\w-]+\.local\b/gi, '[ip]')
    .replace(/(?:\/home\/|\/Users\/|[A-Za-z]:\\+Users\\+)[^\s\\/"']+/g, '[pasta pessoal]')
    .replace(/[A-Za-z0-9_-]{60,}/g, '[código]');
}

export function log(area, text) {
  const at = ((Date.now() - started) / 1000).toFixed(1).padStart(7);
  lines.push(`${at}s ${area}: ${redact(text).replace(/\s+/g, ' ').slice(0, MAX_CHARS)}`);
  if (lines.length > MAX_LINES) lines.splice(0, lines.length - MAX_LINES);
}

/** O texto que a pessoa copia. `extra` são linhas de resumo (rede, transmissão). */
export function logText(extra = []) {
  const bridge = globalThis.ghostseat;
  const where = bridge ? `aplicativo ${bridge.version}, ${bridge.platform}` : 'navegador';
  const agent = globalThis.navigator?.userAgent ?? '';
  const browser = /(Firefox|Edg|OPR|Chrome|Safari)\/\d+/.exec(agent)?.[0] ?? '';
  return [`Log do Ghostseat (${where}${browser ? `, ${browser}` : ''})`, `Copiado em ${new Date().toISOString().slice(0, 16)}Z, ${Math.round((Date.now() - started) / 60_000)} min depois de abrir`, ...extra.map(redact), '', ...lines].join('\n');
}

if (globalThis.addEventListener && globalThis.document) {
  addEventListener('error', (e) => log('erro', `${e.message} (${(e.filename ?? '').split('/').at(-1)}:${e.lineno})`));
  addEventListener('unhandledrejection', (e) => log('erro', e.reason?.message ?? e.reason));
}
