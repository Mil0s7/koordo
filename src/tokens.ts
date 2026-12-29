import { lang, t } from './i18n.ts';
import type { Tokens } from './state/types.ts';

export const compact = (n: number) => new Intl.NumberFormat(lang, { notation: 'compact', maximumFractionDigits: 1 }).format(n);
const full = (n: number) => new Intl.NumberFormat(lang).format(n);

export const tokensLabel = (x: Tokens) => `${compact(x.input + x.read + x.write + x.output)} ${t('tokens', 'tokenów', 'tokens')}`;

/** Tekst pod kursorem: skąd wzięła się suma. */
export const tokensTitle = (x: Tokens) => [
  `${t('Input', 'Wejście', 'Entrada')}: ${full(x.input)}`,
  `${t('Read from cache', 'Odczyt z cache', 'Lectura de caché')}: ${full(x.read)}`,
  `${t('Written to cache', 'Zapis do cache', 'Escritura en caché')}: ${full(x.write)}`,
  `${t('Output', 'Wyjście', 'Salida')}: ${full(x.output)}`,
  t('All model calls in this task, without subagents.', 'Wszystkie zapytania do modelu w tej pracy, bez podagentów.', 'Todas las llamadas al modelo en esta tarea, sin subagentes.'),
].join('\n');
