// The two languages of the interface. Texts are written in Portuguese where they are used, as tr`…`, and the English
// ones are in en.mjs. The language is the one the person chose or, without a choice, the one of the system.
import { EN } from './en.mjs';

const KEY = 'ghostseat.language';
/** The name of each one, in itself. */
export const LANGUAGES = { pt: 'Português', en: 'English' };

const bridge = globalThis.ghostseatHost ?? globalThis.ghostseat;

function chosen() {
  try {
    return globalThis.ghostseatHost ? bridge.get().language : JSON.parse(localStorage.getItem(KEY));
  } catch {
    return null;
  }
}

/** Portuguese for whoever uses it, and English for everybody else. */
export const fitting = (system) => (/^pt\b/i.test(system ?? '') ? 'pt' : 'en');

const saved = chosen();
// Without a page (tests of the logic), it stays in the language the texts are written in.
export const language = !globalThis.document ? 'pt' : saved in LANGUAGES ? saved : fitting(bridge?.system ?? navigator.language);
export const locale = language === 'pt' ? 'pt-BR' : 'en-US';

/** Changes the language. The page opens again, because its texts are already on screen. */
export function setLanguage(to) {
  if (globalThis.ghostseatHost) bridge.setLanguage(to);
  else {
    try {
      localStorage.setItem(KEY, JSON.stringify(to));
    } catch {
      return; // A private window without storage: opening again would change nothing.
    }
  }
  location.reload();
}

/** How a text with values looks in the dictionary: `${n} pessoas` is '{0} pessoas'. */
const keyOf = (parts) => parts.reduce((all, part, i) => (i ? `${all}{${i - 1}}${part}` : part));

/** `tr\`Sair||panel\``: what comes after || only tells apart two texts that are the same in Portuguese. */
export function tr(parts, ...values) {
  const key = keyOf(parts);
  return ((language === 'en' && EN[key]) || key.split('||')[0]).replace(/\{(\d)\}/g, (_all, i) => values[i]);
}

/** A number as people write it: 7,5 or 7.5. */
export const number = (n) => Number(n).toLocaleString(locale, { maximumFractionDigits: 1 });

if (globalThis.document) document.documentElement.lang = locale;
