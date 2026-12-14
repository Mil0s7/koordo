// Every string is written inline in all languages: t('English', 'Polski', 'Español').
export const LANGS = ['en', 'pl', 'es'] as const;
export type Lang = (typeof LANGS)[number];

// node (tests) has no localStorage
const saved = globalThis.localStorage?.getItem('lang');
export let lang: Lang = LANGS.find((id) => id === saved) ?? 'en';

export const t = (en: string, pl: string, es: string) => (lang === 'pl' ? pl : lang === 'es' ? es : en);

export const setLang = (next: Lang) => void (lang = next);

/** Reload, so that nothing on screen stays in the old language. */
export function switchLang(next: Lang) {
  localStorage.setItem('lang', next);
  location.reload();
}
