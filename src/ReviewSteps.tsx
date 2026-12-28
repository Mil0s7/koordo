import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { t } from './i18n.ts';
import { labels, topics, type ReviewReport, type Status } from './reviewReport.ts';
import type { Job } from './state.ts';

type Row = { name: string; status: Status | 'pending'; detail?: string; prose?: boolean };

function Sign({ status }: { status: Row['status'] }) {
  if (status === 'pass') return <svg viewBox="0 0 16 16"><path d="M3 8.5l3.2 3L13 4.5" /></svg>;
  return <b>{{ fail: '✕', warn: '!', skip: '–', pending: '' }[status]}</b>;
}

const Line = ({ row, open }: { row: Row; open?: boolean }) => {
  const head = <><Sign status={row.status} />{row.name}</>;
  if (!row.detail) return <div className={`review-line ${row.status}`}>{head}</div>;
  return (
    <details className={`review-finding ${row.status}`} open={open}>
      <summary className={`review-line ${row.status}`}>{head}</summary>
      {row.prose ? (
        // słowa agenta wyglądają jak w czacie; wynik polecenia zostaje surowy
        <div className="text">
          <Markdown remarkPlugins={[remarkGfm]} components={{ a: ({ href, children }) => <span title={href}>{children}</span>, img: ({ alt }) => <span>{alt}</span> }}>{row.detail}</Markdown>
        </div>
      ) : <p>{row.detail}</p>}
    </details>
  );
};

export function ReviewSteps({ report }: { report: Job | ReviewReport }) {
  const live = !('status' in report);
  const findings = report.findings ?? {};
  const names = labels();
  const automated = !live && report.automatedOnly;
  const ids = automated ? [] : [...new Set([...topics(report.light), ...Object.keys(findings)])];
  const all: Row[] = [
    ...ids.map((id) => ({ name: names[id], status: findings[id]?.status ?? (live ? 'pending' as const : 'skip' as const), detail: findings[id]?.detail, prose: true })),
    ...(report.checks ?? []).map((check) => ({ name: check.name, status: check.ok ? 'pass' as const : 'fail' as const, detail: check.output })),
  ];
  // po pracy na wierzchu jest to, co wymaga uwagi; reszta chowa się w jednej linii
  const attention = live ? [] : (['fail', 'warn', 'skip'] as const).flatMap((status) => all.filter((row) => row.status === status));
  const passed = all.filter((row) => row.status === 'pass');
  const count = (status: Status) => all.filter((row) => row.status === status).length;
  const verdict = live ? `${Object.keys(findings).length}/${ids.length}`
    : count('fail') ? `${t('to fix', 'do poprawy', 'por corregir')}: ${count('fail')}`
    : count('warn') ? `${t('suggestions', 'sugestie', 'sugerencias')}: ${count('warn')}`
    : report.status === 'pass' ? t('all good', 'wszystko gra', 'todo bien')
    : t('unverified', 'niezweryfikowane', 'sin verificar');
  const title = automated ? t('Automated checks', 'Sprawdzenia automatyczne', 'Comprobaciones automáticas')
    : report.light ? t('Quick review', 'Lekka recenzja', 'Revisión rápida') : t('Code review', 'Recenzja kodu', 'Revisión de código');
  return (
    <details className="card review-steps" open={live || report.status === 'fail' || report.status === 'warn'}>
      <summary title={report.task.split('\n')[0].slice(0, 300)}>
        {title}{report.round > 0 && ` · ${t('round', 'runda', 'ronda')} ${report.round + 1}`}
        <span className={live ? undefined : report.status} aria-live="polite">{verdict}</span>
      </summary>
      <div>
        {live ? all.map((row, i) => <Line key={i} row={row} />) : (
          <>
            {attention.map((row, i) => <Line key={i} row={row} open={row.status !== 'skip'} />)}
            {passed.length > 0 && (
              <details className="review-passed">
                <summary className="review-line pass"><Sign status="pass" />{t('No remarks', 'Bez zastrzeżeń', 'Sin observaciones')}: {passed.length}</summary>
                {passed.map((row, i) => <Line key={i} row={row} />)}
              </details>
            )}
          </>
        )}
      </div>
    </details>
  );
}
