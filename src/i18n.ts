// Two languages, so every string is written inline as a pair: t('English', 'Polski').
export type Lang = 'en' | 'pl';

// node (tests) has no localStorage
export let lang: Lang = globalThis.localStorage?.getItem('lang') === 'pl' ? 'pl' : 'en';

export const t = (en: string, pl: string) => (lang === 'pl' ? pl : en);

export const setLang = (next: Lang) => void (lang = next);

/** Reload, so that nothing on screen stays in the old language. */
export function switchLang(next: Lang) {
  localStorage.setItem('lang', next);
  location.reload();
}
