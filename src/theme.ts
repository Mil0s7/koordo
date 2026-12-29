// Motyw okna: kolory siedzą w styles.css, tu tylko wybór i pasek tytułu systemu.
import { invoke } from '@tauri-apps/api/core';
import { web } from './web.ts';

// pierwszy, śliwkowy, to kolor Koordo: ma go każdy, kto sam nie wybrał innego
const THEMES = ['plum', 'dark', 'gray', 'light'] as const;
export type Theme = (typeof THEMES)[number];
export const theme = (): Theme => THEMES.find((id) => id === localStorage.getItem('koordo.theme')) ?? THEMES[0];

export function applyTheme() {
  document.documentElement.dataset.theme = theme();
  // diagramy w czacie rysują się w kolorach motywu
  window.dispatchEvent(new Event('theme'));
  if (!web) invoke('set_theme', { theme: theme() }).catch(console.error);
}

export function setTheme(next: Theme) {
  localStorage.setItem('koordo.theme', next);
  applyTheme();
}
