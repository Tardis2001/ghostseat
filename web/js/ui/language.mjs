// The choice of the language: a button on the first screens, and a line in the settings.
import { language, LANGUAGES, setLanguage, tr } from '../i18n.mjs';
import { row } from './controls.mjs';
import { h } from './dom.mjs';
import { icon } from './icons.mjs';

const other = Object.keys(LANGUAGES).find((id) => id !== language);

/** Says the language it changes to, in that language: whoever needs it can read it. */
export const languageButton = (kind = '') => h(`button.btn.plain.language${kind}`, { type: 'button', lang: other, onclick: () => setLanguage(other) }, icon('globe', 16), LANGUAGES[other]);

/** Changing it opens the page again, which would take the person out of the room. */
export function languageRow({ inRoom }) {
  const select = h('select', { 'aria-label': tr`Idioma`, disabled: inRoom, onchange: () => setLanguage(select.value) },
    Object.entries(LANGUAGES).map(([id, name]) => h('option', { value: id }, name)));
  select.value = language;
  return row(tr`Idioma`, inRoom ? tr`Saia da sala para trocar o idioma.` : tr`Começa no idioma do sistema.`, select).el;
}
