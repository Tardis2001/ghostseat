// The record of what happened, for the person to copy and send when something fails. It has a maximum size and never
// leaves the computer by itself. The app also keeps it in a file (app/logbook.mjs), a page only in memory. Before keeping a
// line, it takes out what is personal.

const MAX_LINES = 400;
const MAX_CHARS = 300;
const lines = [];
const started = Date.now();
const secrets = new Set();

/** Names of people in the room, the password and the like: they never show in the record. */
export function hide(...words) {
  for (const w of words) if (typeof w === 'string' && w.trim().length > 1) secrets.add(w.trim());
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function redact(text) {
  let s = String(text);
  // From the longest to the shortest: a name inside another leaves nothing behind.
  for (const w of [...secrets].sort((a, b) => b.length - a.length)) s = s.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escape(w)}(?![\\p{L}\\p{N}])`, 'giu'), '[name]');
  return s
    .replace(/\b(?:https?|wss?|ghostseat|app):\/\/[^\s"')]+/gi, '[link]')
    .replace(/\b[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}\b/g, '[room]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[e-mail]')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g, '[ip]')
    // IPv6 and hardware addresses. A time like 03:12:45 has only three parts and stays.
    .replace(/(?<![\w:])[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,}(?:%\w+)?(?!\w)/gi, (m) => (m.includes('::') || m.split(':').length >= 6 ? '[ip]' : m))
    .replace(/[\w-]+\.local\b/gi, '[ip]')
    .replace(/(?:\/home\/|\/Users\/|[A-Za-z]:\\+Users\\+)[^\s\\/"']+/g, '[personal folder]')
    .replace(/[A-Za-z0-9_-]{60,}/g, '[code]');
}

export function log(area, text) {
  const at = ((Date.now() - started) / 1000).toFixed(1).padStart(7);
  const line = `${at}s ${area}: ${redact(text).replace(/\s+/g, ' ').slice(0, MAX_CHARS)}`;
  lines.push(line);
  globalThis.ghostseat?.log?.add(line);
  if (lines.length > MAX_LINES) lines.splice(0, lines.length - MAX_LINES);
}

let trouble = '';
/** Something went wrong: `stream` or `room`. The home screen offers the log until the person closes the notice. */
export const markTrouble = (kind) => (trouble = kind);
export const troubleNow = () => trouble;

/** The session before, when the app did not close as it should, with a size that fits in a message. */
export function brokenLog() {
  const all = (globalThis.ghostseat?.log?.broken() ?? '').split('\n');
  return all.length > MAX_LINES ? [all[0], ...all.slice(-MAX_LINES)].join('\n') : all.join('\n');
}

/** The text the person copies. `extra` are summary lines (network, stream). */
export function logText(extra = []) {
  const bridge = globalThis.ghostseat;
  const where = bridge ? `app ${bridge.version}, ${bridge.platform}` : 'browser';
  const agent = globalThis.navigator?.userAgent ?? '';
  const browser = /(Firefox|Edg|OPR|Chrome|Safari)\/\d+/.exec(agent)?.[0] ?? '';
  return [`Ghostseat log (${where}${browser ? `, ${browser}` : ''})`, `Copied at ${new Date().toISOString().slice(0, 16)}Z, ${Math.round((Date.now() - started) / 60_000)} min after opening`, ...extra.map(redact), '', ...lines].join('\n');
}

if (globalThis.addEventListener && globalThis.document) {
  addEventListener('error', (e) => log('error', `${e.message} (${(e.filename ?? '').split('/').at(-1)}:${e.lineno})`));
  addEventListener('unhandledrejection', (e) => log('error', e.reason?.message ?? e.reason));
}
