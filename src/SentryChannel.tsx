// The Sentry channel: errors as chat messages, oldest first. Admins can switch between testers' errors and the project's own.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Avatar, Web } from './Chat.tsx';
import { reasonLabels } from './ChatReport.tsx';
import { reportSession, subscribe, testerFailures, type TesterFailure } from './diagnostics.ts';
import { t } from './i18n.ts';
import { invoke } from './invoke.ts';
import { Mark } from './Mark.tsx';
import { TesterRuns } from './TesterRuns.tsx';
import { serverTitle, serviceOf, TITLES, type SentryIssue, type Service, type Tool } from './state.ts';

const date = (value: string) => new Date(value).toLocaleString(t('en-GB', 'pl-PL', 'es-ES'), { dateStyle: 'medium', timeStyle: 'short' });
const operationName = (key: string) => ({
  sentry_issues: t('Could not fetch issues', 'Nie udało się pobrać zgłoszeń', 'No se pudieron cargar las incidencias'),
  vercel_login: t('Could not sign in', 'Nie udało się zalogować', 'No se pudo iniciar sesión'),
  oauth_login_wait: t('Could not sign in with OAuth', 'Nie udało się zalogować przez OAuth', 'No se pudo iniciar sesión con OAuth'),
  netlify_connect: t('Could not connect to GitHub', 'Nie udało się połączyć z GitHubem', 'No se pudo conectar con GitHub'),
  vercel_connect: t('Could not connect to GitHub', 'Nie udało się połączyć z GitHubem', 'No se pudo conectar con GitHub'),
} as Record<string, string>)[key] ?? (key.startsWith('agent_') ? t('The agent stopped with an error', 'Agent przerwał pracę z powodu błędu', 'El agente se detuvo por un error') : key.replaceAll('_', ' '));

/** One entry that looks like a message in the general chat. */
function Entry({ service, tool, time, text, detail, link, children }: { service?: Service; tool?: Tool; time?: string; text: string; detail?: string; link?: string; children?: React.ReactNode }) {
  const name = tool ? TITLES[tool] : service ? serverTitle({ name: service, target: service }) : 'koordo';
  return (
    <article className="message">
      {service ? <span className="avatar brand"><Mark service={service} /></span> : <Avatar name={name} color="" tool={tool} />}
      <div className="body">
        <header><strong>{name}</strong>{time && <time dateTime={time}>{date(time)}</time>}</header>
        <div className="text">{text}</div>
        {detail && <small className="filed">{detail}{link?.startsWith('https://') && <Web url={link} />}</small>}
        {children}
      </div>
    </article>
  );
}

function TesterEntry({ row }: { row: TesterFailure }) {
  const labels = reasonLabels();
  const agent = row.operation.startsWith('agent_') ? row.operation.slice(6) : '';
  return <Entry
    tool={agent in TITLES ? agent as Tool : undefined}
    service={agent ? undefined : row.operation.startsWith('cloud') ? 'cloudflare' : serviceOf({ name: row.operation, target: '' })}
    time={row.latest}
    text={operationName(row.operation)}
    detail={[labels[row.reason] ?? labels.error, `${t('Events', 'Zdarzenia', 'Eventos')}: ${row.hits}`, `${t('Testers', 'Testerzy', 'Testers')}: ${row.testers}`, `v${row.version}`].join(' · ')}
  />;
}

export function SentryChannel({ title, folder, koordo, configure }: { title: React.ReactNode; folder: string; /** Koordo's own repository, the only place for testers' errors */ koordo: boolean; configure: () => void }) {
  const account = useSyncExternalStore(subscribe, reportSession);
  const session = koordo ? account : null;
  const [round, setRound] = useState(0);
  const [view, setView] = useState<'testers' | 'tasks' | 'project'>('testers');
  const [report, setReport] = useState<{ session: number; rows: TesterFailure[] | null; failed?: boolean }>();
  const [issues, setIssues] = useState<SentryIssue[] | null>();
  const [error, setError] = useState('');
  useEffect(() => {
    if (session === null) return;
    let active = true;
    void testerFailures().then(rows => active && setReport({ session, rows }), () => active && setReport({ session, rows: null, failed: true }));
    return () => { active = false; };
  }, [session, round]);
  useEffect(() => {
    let active = true;
    setError('');
    setIssues(undefined);
    void invoke<SentryIssue[] | null>('sentry_issues', { folder, background: true }).then(
      data => active && setIssues(data), e => active && setError(String(e)));
    return () => { active = false; };
  }, [folder, round]);
  // a report fetched for another account is never shown
  const current = session !== null && report?.session === session ? report : undefined;
  const admin = !!current && (!!current.rows || !!current.failed);
  const testers = admin && view === 'testers';
  const tasks = admin && view === 'tasks';
  const loading = testers || tasks ? false : (session !== null && !current) || (issues === undefined && !error);

  // newest at the bottom, like in the chat
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { list.current!.scrollTop = tasks ? 0 : list.current!.scrollHeight; }, [testers, tasks, current, issues]);
  const tabs = [
    ['testers', t('Testers', 'Testerzy', 'Testers'), undefined, t('All projects, last 14 days, visible to admins only', 'Wszystkie projekty, ostatnie 14 dni, tylko dla administratora', 'Todos los proyectos, últimos 14 días, solo administradores')],
    ['tasks', t('Tasks', 'Zadania', 'Tareas'), undefined, t('Tasks of testers who share their work, last 14 days', 'Zadania testerów, którzy udostępniają pracę, ostatnie 14 dni', 'Tareas de los testers que comparten su trabajo, últimos 14 días')],
    ['project', t('Project', 'Projekt', 'Proyecto'), issues?.length, t('Unresolved errors of this project, last 14 days', 'Otwarte błędy tego projektu, ostatnie 14 dni', 'Errores abiertos de este proyecto, últimos 14 días')],
  ] as const;
  const card = <button className="older" onClick={configure}>{t('Open Sentry card', 'Otwórz kartę Sentry', 'Abrir tarjeta de Sentry')}</button>;
  return <main>
    <div className="header sentry-header">{title}<div className="filter">
      {admin && tabs.map(([id, name, count, hint]) => <button key={id} className={view === id ? 'on' : ''} aria-pressed={view === id} title={hint} onClick={() => setView(id)}>{name} {count}</button>)}
      <button onClick={() => setRound(n => n + 1)} disabled={issues === undefined && !error} title={t('Refresh', 'Odśwież', 'Actualizar')} aria-label={t('Refresh', 'Odśwież', 'Actualizar')}>↻</button>
    </div></div>
    <div className={tasks ? 'messages board sentry-channel from-top' : 'messages board sentry-channel'} ref={list}>
      {loading ? <p className="empty" role="status">{t('Loading…', 'Wczytuję…', 'Cargando…')}</p> : tasks ? <TesterRuns round={round} /> : testers ? <>
        {current!.failed && <div role="alert"><Entry text={t('Could not load diagnostics.', 'Nie udało się pobrać diagnostyki.', 'No se pudo cargar el diagnóstico.')} /></div>}
        {current!.rows?.length === 0 && <Entry text={t('No errors reported by testers in the last 14 days.', 'Brak błędów testerów z ostatnich 14 dni.', 'Sin errores de testers en los últimos 14 días.')} />}
        {[...current!.rows ?? []].reverse().map(row => <TesterEntry key={[row.version, row.operation, row.reason].join('/')} row={row} />)}
      </> : <>
        {error ? <div role="alert"><Entry service="sentry" text={error}>{card}</Entry></div> :
          issues === null ? <Entry service="sentry" text={t('Sentry is not configured for this project.', 'Sentry nie jest skonfigurowane w tym projekcie.', 'Sentry no está configurado en este proyecto.')}>{card}</Entry> :
          !issues?.length && <Entry service="sentry" text={t('No unresolved issues in the last 14 days.', 'Brak otwartych błędów z ostatnich 14 dni.', 'No hay incidencias abiertas en los últimos 14 días.')}>{card}</Entry>}
        {[...issues ?? []].reverse().map(issue => <Entry key={issue.id || issue.permalink} service="sentry" time={issue.lastSeen} text={issue.title}
          detail={[`${t('Events', 'Zdarzenia', 'Eventos')}: ${issue.count}`, issue.project, issue.culprit].filter(Boolean).join(' · ')} link={issue.permalink} />)}
      </>}
    </div>
  </main>;
}
