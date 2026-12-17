import { t } from './i18n.ts';

export const topics = (light = false) => light
  ? ['logic', 'requirements', 'regression']
  : ['syntax', 'logic', 'requirements', 'security', 'performance', 'quality', 'regression', 'edge'];

export const labels = (): Record<string, string> => ({
  syntax: t('Syntax and types', 'Składnia i typy', 'Sintaxis y tipos'),
  logic: t('Logic', 'Logika działania', 'Lógica'),
  requirements: t('Requirements', 'Zgodność z wymaganiami', 'Requisitos'),
  security: t('Security', 'Bezpieczeństwo', 'Seguridad'),
  performance: t('Performance', 'Wydajność', 'Rendimiento'),
  quality: t('Code quality', 'Jakość kodu', 'Calidad del código'),
  regression: t('Regressions', 'Regresje', 'Regresiones'),
  edge: t('Edge cases', 'Przypadki brzegowe', 'Casos límite'),
});

export type Status = 'pass' | 'warn' | 'fail' | 'skip';
export type Finding = { status: Status; detail: string };
export type Findings = Record<string, Finding>;
export type ReviewReport = {
  reviewer?: string;
  automatedOnly?: boolean;
  status: Status;
  findings: Findings;
  light?: boolean;
  checks: { name: string; ok: boolean; output?: string }[];
  task: string;
  round: number;
};

export function instructions(light: boolean) {
  const names = labels();
  return '\n\n' + t(
    'Report each completed check on a separate line as you go. Use pass, warn (suggestion), fail (blocking error with file and line) or skip (cannot verify). Give concrete evidence. Finish with FIX for any fail, otherwise OK.',
    'Raportuj każdy zakończony krok w osobnym wierszu w trakcie pracy. Użyj pass, warn (sugestia), fail (błąd z plikiem i numerem linii) lub skip (nie da się sprawdzić). Podaj konkretne uzasadnienie. Werdykt końcowy to POPRAW przy dowolnym fail, w przeciwnym razie OK.',
    'Informa de cada comprobación en una línea al completarla. Usa pass, warn (sugerencia), fail (error con archivo y línea) o skip (no verificable). Incluye evidencia. Termina con FIX si hay algún fail, de lo contrario OK.',
  ) + '\n[review logic pass] …\n' + topics(light).map((id) => id + ' = ' + names[id]).join(', ');
}

export function readProgress(raw: string, previous: Findings = {}) {
  const findings = { ...previous };
  const text = raw.split(/\r?\n/).filter((line) => {
    const match = /^\s*(?:[-*] )?\[review (\w+) (pass|warn|fail|skip)\]\s+(.+?)\s*$/.exec(line);
    if (!match || !topics().includes(match[1])) return true;
    const [, id, value, detail] = match;
    const status = value as Status;
    const old = findings[id];
    const rank = { skip: 0, pass: 1, warn: 2, fail: 3 };
    if (!old || rank[status] > rank[old.status]) findings[id] = { status, detail };
    else if (old.status === status && !old.detail.split('\n').includes(detail)) findings[id] = { status, detail: old.detail + '\n' + detail };
    return false;
  }).join('\n').trim();
  return { findings, text };
}
