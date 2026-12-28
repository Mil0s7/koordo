// Trwające przebiegi GitHub Actions na czacie: zadania i kroki na żywo, skądkolwiek ruszyły.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { advance, dismiss, FRESH, lasted, live, rows, summary, took, type Run, type Watch } from './actions.ts';
import { Avatar, Web } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';
import { TechMark } from './Tech.tsx';
import { clock } from './state.ts';
import { web } from './web.ts';

// przeżywa zmianę projektu i zamknięcie programu, więc po powrocie widać, jak skończył się śledzony przebieg
const SAVED = 'actions';
const watches = new Map<string, Watch>();
try {
  for (const [folder, watch] of Object.entries(JSON.parse(localStorage.getItem(SAVED) ?? '{}') as Record<string, Watch>)) watches.set(folder, { ...FRESH, ...watch });
} catch {
  // uszkodzony zapis: zaczynamy bez kart
}
const keep = (folder: string, watch: Watch) => {
  watches.set(folder, watch);
  localStorage.setItem(SAVED, JSON.stringify(Object.fromEntries(watches)));
};

export function useActions(folder: string, sha?: string) {
  const [shown, setShown] = useState<{ folder: string; runs: Run[] }>({ folder, runs: [] });
  useEffect(() => {
    if (web) return;
    let gone = false;
    let timer = 0;
    const watch = () => watches.get(folder) ?? FRESH;
    // zakończone karty widać od razu, nie dopiero po odpowiedzi GitHuba
    setShown({ folder, runs: watch().ended });
    const poll = async () => {
      let busy = !!sha;
      try {
        const found = await invoke<Run[]>('github_runs', { folder, follow: Object.keys(watch().mine).map(Number) });
        if (gone) return;
        const next = advance(watch(), found, sha);
        keep(folder, next.watch);
        setShown({ folder, runs: next.shown });
        for (const run of next.finished) window.dispatchEvent(new CustomEvent('actions-done', { detail: { folder, text: summary(run) } }));
        busy ||= next.shown.some(live);
      } catch {
        // bez sieci albo `gh` karta czeka na następną próbę
      }
      if (!gone) timer = window.setTimeout(poll, busy ? 10_000 : 30_000);
    };
    void poll();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [folder, sha]);
  const close = (id: number) => {
    keep(folder, dismiss(watches.get(folder) ?? FRESH, id));
    setShown((now) => ({ ...now, runs: now.runs.filter((run) => run.id !== id) }));
  };
  return { runs: shown.folder === folder ? shown.runs : [], close };
}

export function Actions({ run, close }: { run: Run; close: () => void }) {
  const running = live(run);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  return (
    <article className="message" data-card="actions">
      <Avatar name="koordo" color="" />
      <div className="body">
        <header>
          <strong>koordo</strong>
          <time>{clock(Date.parse(run.started))}</time>
        </header>
        <div className="card cloud github">
          <div className="title">
            <Mark service="github" />
            GitHub Actions · {run.name}
            <span className="after">
              <time>{lasted(run, running ? now : undefined)}</time>
              <Web url={run.url} />
              <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
                ✕
              </button>
            </span>
          </div>
          <small title={run.title}>{run.branch} · {run.title}</small>
          <div className="run-rows">
            {rows(run).map((row, i) => (
              <div key={i} className={row.inner ? 'inner' : undefined}>
                <Row state={row.state === 'skipped' ? 'wait' : row.state} time={[row.count, took(row, now)].filter(Boolean).join(' · ')} text={row.os ? <><TechMark name={row.os} />{row.name}</> : row.name} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </article>
  );
}
