// Reads the texts of the interface out of its code: every tr`…`, and what was left without it.
import { readdirSync, readFileSync } from 'node:fs';
export function literals(src) {
  const out = []; let i = 0, n = src.length, prev = '';
  const stack = [];
  while (i < n) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i) + 2; continue; }
    if (c === '/' && /[=(,:[!&|?{};\n]/.test(prev)) { i++; let cls = false; while (src[i] !== '/' || cls) { if (src[i] === '\\') i++; else if (src[i] === '[') cls = true; else if (src[i] === ']') cls = false; i++; } i++; prev = '/'; continue; }
    if (c === "'" || c === '"') { const s = i++; while (src[i] !== c) { if (src[i] === '\\') i++; i++; } i++; out.push({ s, e: i, q: c, text: src.slice(s + 1, i - 1) }); prev = c; continue; }
    if (c === '`') { const s = i; stack.push({ s, parts: '' }); i++; i = tpl(i); prev = '`'; continue; }
    if (c === '{') stack.length && stack.at(-1).depth !== undefined && stack.at(-1).depth++;
    if (c === '}' && stack.length && stack.at(-1).depth !== undefined) { if (stack.at(-1).depth === 0) { delete stack.at(-1).depth; i++; i = tpl(i); prev = '`'; continue; } stack.at(-1).depth--; }
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  function tpl(j) {
    while (true) {
      if (src[j] === '\\') { j += 2; continue; }
      if (src[j] === '`') { const t = stack.pop(); out.push({ s: t.s, e: j + 1, q: '`', text: src.slice(t.s + 1, j) }); return j + 1; }
      if (src[j] === '$' && src[j + 1] === '{') { stack.at(-1).depth = 0; return j + 2; }
      j++;
    }
  }
  return out;
}

/** `a ${x} b` → 'a {0} b', like web/js/i18n.mjs, with any code inside the braces. */
function keyOf(text) {
  let out = '';
  for (let i = 0, n = 0; i < text.length;) {
    if (text[i] !== '$' || text[i + 1] !== '{') {
      out += text[i++];
      continue;
    }
    i += 2;
    for (let deep = 1; deep; i++) deep += text[i] === '{' ? 1 : text[i] === '}' ? -1 : 0;
    out += `{${n++}}`;
  }
  return out;
}

/** Every text: `{ file, line, text, marked }`. `marked`: it goes through tr. */
export function texts(root) {
  return ['web/js/', 'web/js/ui/'].flatMap((dir) => readdirSync(root + dir).filter((f) => f.endsWith('.mjs') && f !== 'en.mjs').flatMap((f) => {
    const src = readFileSync(root + dir + f, 'utf8');
    return literals(src).map((l) => ({ file: dir + f, line: src.slice(0, l.s).split('\n').length, text: l.text, marked: l.q === '`' && /\btr$/.test(src.slice(Math.max(0, l.s - 3), l.s)), key: keyOf(l.text) }));
  }));
}
