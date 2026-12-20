// Przebiegi GitHub Actions bez Reacta, żeby dały się testować: `node --test src/actions.test.ts`.
import { t } from './i18n.ts';
import { duration } from './state.ts';

export type Phase = 'wait' | 'now' | 'done' | 'skipped' | 'failed';
export type Step = { name: string; state: Phase };
export type Job = Step & { steps: Step[] };
/** To, co oddaje `github_runs` w publish.rs. */
export type Run = { id: number; name: string; title: string; branch: string; sha: string; url: string; started: string; updated: string; state: Phase; jobs: Job[] };

/** `mine`: śledzone przebiegi i to, czy pochodzą z wysyłki z koordo; `closed`: karty zamknięte przez Ciebie. */
export type Watch = { mine: Record<number, boolean>; ended: Run[]; closed: number[] };
export const FRESH: Watch = { mine: {}, ended: [], closed: [] };

export const live = (run: Run) => run.state === 'now' || run.state === 'wait';

/**
 * Nowa odpowiedź GitHuba. `sha` to commit wysłany z koordo: o jego wyniku pisze `ciResult`, więc nie ogłaszamy go drugi raz.
 * Karta zakończonego przebiegu zostaje, dopóki jej nie zamkniesz albo nie ruszy nowszy przebieg tego samego workflow;
 * nieudaną zastępuje tylko przebieg z tej samej gałęzi, żeby błąd nie zniknął przez cudzą pracę.
 */
export function advance(watch: Watch, found: Run[], sha?: string): { watch: Watch; shown: Run[]; finished: Run[] } {
  const open = found.filter((run) => !watch.closed.includes(run.id));
  const active = open.filter(live);
  const fresh = open.filter((run) => !live(run) && run.id in watch.mine);
  const mine = Object.fromEntries(active.map((run) => [run.id, watch.mine[run.id] || run.sha === sha]));
  const all = [...watch.ended, ...fresh];
  // numery przebiegów rosną, a ponowiony zachowuje swój
  const ended = all
    .filter((old) => ![...all, ...active].some((run) => run !== old && run.id >= old.id && run.name === old.name && (old.state !== 'failed' || run.branch === old.branch)))
    .slice(-10);
  return {
    watch: { ...watch, mine, ended },
    shown: [...ended, ...active].sort((a, b) => Date.parse(a.started) - Date.parse(b.started)),
    finished: fresh.filter((run) => run.state !== 'failed' && !watch.mine[run.id]),
  };
}

export const dismiss = (watch: Watch, id: number): Watch => {
  const { [id]: _, ...mine } = watch.mine;
  return { mine, ended: watch.ended.filter((run) => run.id !== id), closed: [...watch.closed, id].slice(-50) };
};

/** Miejsce karty między wiadomościami: przed pierwszą napisaną po starcie przebiegu. Wpisy bez daty są starsze niż daty. */
export const placeOf = (posts: { created?: number }[], run: Run) => {
  const next = posts.findIndex((post) => (post.created ?? 0) > Date.parse(run.started));
  return next < 0 ? posts.length : next;
};

/** System, dla którego jest zadanie, po jego nazwie: „windows”, „macos (aarch64-apple-darwin)”, „test (ubuntu-latest)”. */
export const system = (job: string) =>
  /\bwindows\b/i.test(job) ? 'Windows' : /\b(macos|darwin)\b/i.test(job) ? 'macOS' : /\b(linux|ubuntu|debian)\b/i.test(job) ? 'Linux' : undefined;

/**
 * Wiersze karty: jedno zadanie to same kroki, kilka zadań to ich lista z krokami tego, które trwa albo padło.
 * Gdy trwa kilka naraz, każde ma jeden wiersz z bieżącym krokiem, bo pełne listy nie mieszczą się na karcie.
 */
export function rows(run: Run): (Step & { inner?: boolean; os?: string })[] {
  const steps = (job: Job) => job.steps.filter((step) => !/^(Post |Complete job$)/.test(step.name) || step.state === 'failed');
  const [only] = run.jobs;
  if (!only) return [{ name: t('Waiting for a machine…', 'Czeka na maszynę…', 'Esperando una máquina…'), state: run.state }];
  if (run.jobs.length === 1 && only.steps.length) return steps(only);
  const several = run.jobs.filter((job) => job.state === 'now').length > 1;
  const current = (job: Job) => (several && job.state === 'now' && job.steps.find((step) => step.state === 'now')?.name) || '';
  return run.jobs.flatMap((job) => [
    { name: [job.name, current(job)].filter(Boolean).join(' · '), state: job.state, os: system(job.name) },
    ...((job.state === 'now' && !several) || job.state === 'failed' ? steps(job).map((step) => ({ ...step, inner: true })) : []),
  ]);
}

export const lasted = (run: Run, now = Date.parse(run.updated)) => duration(Math.max(0, Math.floor((now - Date.parse(run.started)) / 1000)));

/** Ślad na czacie po zakończonym przebiegu; karta znika z zamknięciem programu, a ta linia zostaje. */
export const summary = (run: Run) =>
  run.state === 'done' ? `✓ GitHub Actions: ${run.name} · ${lasted(run)}` : `GitHub Actions: ${run.name} · ${t('cancelled', 'przerwane', 'cancelado')}`;
