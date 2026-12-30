import { useEffect, useState, useSyncExternalStore } from 'react';
import { Web } from './Chat.tsx';
import { reasonLabels } from './ChatReport.tsx';
import { reportSession, subscribe, testerFailures, type TesterFailure } from './diagnostics.ts';
import { t } from './i18n.ts';
import { invoke } from './invoke.ts';
import { TITLES, type SentryIssue, type Tool } from './state.ts';

const date = (value: string) => new Date(value).toLocaleString(t('en-GB', 'pl-PL', 'es-ES'), { dateStyle: 'medium', timeStyle: 'short' });
function operationName(key: string) {
  const names: Record<string, string> = {
    sentry_issues: t('Sentry · Fetch issues', 'Sentry · Pobieranie zgłoszeń', 'Sentry · Cargar incidencias'),
    vercel_login: t('Vercel · Sign in', 'Vercel · Logowanie', 'Vercel · Inicio de sesión'),
    oauth_login_wait: t('OAuth · Authorization', 'OAuth · Autoryzacja', 'OAuth · Autorización'),
    netlify_connect: 'Netlify · GitHub', vercel_connect: 'Vercel · GitHub',
  };
  return names[key] ?? (key.startsWith('agent_') && TITLES[key.slice(6) as Tool] || key.replaceAll('_', ' '));
}

function TesterErrors({ round }: { round: number }) {
  const [rows, setRows] = useState<TesterFailure[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    setFailed(false);
    setRows(null);
    void testerFailures().then(data => active && setRows(data), () => active && setFailed(true));
    return () => { active = false; };
  }, [round]);
  const labels = reasonLabels();
  if (failed) return <p className="issue" role="alert">{t('Could not load diagnostics.', 'Nie udało się pobrać diagnostyki.', 'No se pudo cargar el diagnóstico.')}</p>;
  if (!rows) return null;
  return <section>
    <h3>{t('Koordo testers', 'Testerzy Koordo', 'Testers de Koordo')}</h3>
    <p className="scope">{t('All projects · Last 14 days · Admin only', 'Wszystkie projekty · Ostatnie 14 dni · Tylko dla administratora', 'Todos los proyectos · Últimos 14 días · Solo administradores')}</p>
    {!rows.length && <p className="empty">{t('No errors reported.', 'Brak zgłoszonych błędów.', 'No hay errores registrados.')}</p>}
    {rows.map(r => <div className="failure-row" key={[r.version,r.operation,r.reason].join('/')}>
      <div><b>{operationName(r.operation)}</b><small>{labels[r.reason] ?? labels.error} · v{r.version}</small></div>
      <div><b>{t('Events', 'Zdarzenia', 'Eventos')} {r.hits} · {t('Testers', 'Testerzy', 'Testers')} {r.testers}</b><small>{date(r.latest)}</small></div>
    </div>)}
  </section>;
}

export function SentryChannel({ title, folder, configure }: { title: React.ReactNode; folder: string; configure: () => void }) {
  const session = useSyncExternalStore(subscribe, reportSession);
  const [round, setRound] = useState(0);
  const [issues, setIssues] = useState<SentryIssue[] | null>();
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setError('');
    setIssues(undefined);
    void invoke<SentryIssue[] | null>('sentry_issues', { folder, background: true }).then(
      data => active && setIssues(data), e => active && setError(String(e)));
    return () => { active = false; };
  }, [folder, round]);
  return <main>
    <div className="header">{title}<div className="filter">
      <button onClick={() => setRound(n => n + 1)} disabled={issues === undefined && !error}>{t('Refresh', 'Odśwież', 'Actualizar')}</button>
    </div></div>
    <div className="messages board sentry-channel">
      {session !== null && <TesterErrors key={session} round={round} />}
      <section>
        <div className="project-errors"><h3>{t('Project errors', 'Błędy projektu', 'Errores del proyecto')}</h3>
          <button className="act" onClick={configure}>{t('Open Sentry card', 'Otwórz kartę Sentry', 'Abrir tarjeta de Sentry')}</button>
        </div>
        {error ? <pre className="issue" role="alert">{error}</pre> :
          issues === undefined ? <p className="empty" role="status">{t('Loading…', 'Wczytuję…', 'Cargando…')}</p> :
          issues === null ? <p className="empty">{t('Sentry is not configured for this project.', 'Sentry nie jest skonfigurowane w tym projekcie.', 'Sentry no está configurado en este proyecto.')}</p> :
          !issues.length && <p className="empty">{t('No unresolved issues in the last 14 days.', 'Brak otwartych błędów z ostatnich 14 dni.', 'No hay incidencias abiertas en los últimos 14 días.')}</p>}
        {issues?.map(issue => <div className="failure-row" key={issue.id || issue.permalink}>
          <div><b>{issue.title}</b><small>{[issue.project, issue.culprit].filter(Boolean).join(' · ')}</small></div>
          <div><b>{issue.count} ×</b> {issue.permalink.startsWith('https://') && <Web url={issue.permalink} />}<small>{date(issue.lastSeen)}</small></div>
        </div>)}
      </section>
    </div>
  </main>;
}
