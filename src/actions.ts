// Przebiegi GitHub Actions bez Reacta, żeby dały się testować: `node --test src/actions.test.ts`.
import { t } from './i18n.ts';
import { duration } from './state.ts';

export type Phase = 'wait' | 'now' | 'done' | 'skipped' | 'failed';
export type Step = { name: string; state: Phase };
export type Job = Step & { steps: Step[] };
/** To, co oddaje `github_runs` w publish.rs. */
export type Run = { id: number; name: string; title: string; branch: string; sha: string; url: string; started: string; updated: string; state: Phase; jobs: Job[] };

/** `mine`: śledzone przebiegi i to, czy pochodzą z wysyłki z koordo; `closed`: karty zamknięte przez Ciebie. */
export type Watch = { mine: Record<number, boolean>; failed: Run[]; closed: number[] };
export const FRESH: Watch = { mine: {}, failed: [], closed: [] };

export const live = (run: Run) => run.state === 'now' || run.state === 'wait';

/**
 * Nowa odpowiedź GitHuba. `sha` to commit wysłany z koordo: o jego wyniku pisze `ciResult`, więc nie ogłaszamy go drugi raz.
 * Nieudany przebieg zostaje na karcie, dopóki jej nie zamkniesz albo nie ruszy nowszy z tej samej gałęzi.
 */
export function advance(watch: Watch, found: Run[], sha?: string): { watch: Watch; shown: Run[]; finished: Run[] } {
  const open = found.filter((run) => !watch.closed.includes(run.id));
  const active = open.filter(live);
  const ended = open.filter((run) => !live(run) && run.id in watch.mine);
  const mine = Object.fromEntries(active.map((run) => [run.id, watch.mine[run.id] || run.sha === sha]));
  const failed = [...watch.failed, ...ended.filter((run) => run.state === 'failed')]
    .filter((old) => !active.some((run) => run.name === old.name && run.branch === old.branch));
  return {
    watch: { ...watch, mine, failed },
    shown: [...failed, ...active],
    finished: ended.filter((run) => run.state !== 'failed' && !watch.mine[run.id]),
  };
}

export const dismiss = (watch: Watch, id: number): Watch => {
  const { [id]: _, ...mine } = watch.mine;
  return { mine, failed: watch.failed.filter((run) => run.id !== id), closed: [...watch.closed, id] };
};

/** Wiersze karty: jedno zadanie to same kroki, kilka zadań to ich lista z krokami tego, które trwa albo padło. */
export function rows(run: Run): (Step & { inner?: boolean })[] {
  const steps = (job: Job) => job.steps.filter((step) => !/^(Post |Complete job$)/.test(step.name) || step.state === 'failed');
  const [only] = run.jobs;
  if (!only) return [{ name: t('Waiting for a machine…', 'Czeka na maszynę…', 'Esperando una máquina…'), state: run.state }];
  if (run.jobs.length === 1 && only.steps.length) return steps(only);
  return run.jobs.flatMap((job) => [
    { name: job.name, state: job.state },
    ...(job.state === 'now' || job.state === 'failed' ? steps(job).map((step) => ({ ...step, inner: true })) : []),
  ]);
}

export const lasted = (run: Run, now = Date.parse(run.updated)) => duration(Math.max(0, Math.floor((now - Date.parse(run.started)) / 1000)));

/** Ślad na czacie po przebiegu, którego karta właśnie znika. */
export const summary = (run: Run) =>
  run.state === 'done' ? `✓ GitHub Actions: ${run.name} · ${lasted(run)}` : `GitHub Actions: ${run.name} · ${t('cancelled', 'przerwane', 'cancelado')}`;
