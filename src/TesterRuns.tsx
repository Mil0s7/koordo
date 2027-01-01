// Testers' tasks for an admin: who runs what, how it ended and, after opening one, every step with its reason.
import { useEffect, useState } from 'react';
import { t } from './i18n.ts';
import { TITLES, type Tool } from './state.ts';
import { sharedRuns, timeline, type SharedEvent, type SharedRun } from './workLog.ts';

const clock = (value: string) => new Date(value).toLocaleTimeString(t('en-GB', 'pl-PL', 'es-ES'));
const date = (value: string) => new Date(value).toLocaleString(t('en-GB', 'pl-PL', 'es-ES'), { dateStyle: 'short', timeStyle: 'short' });
const lasted = (run: SharedRun) => {
  const seconds = Math.max(0, Math.round((Date.parse(run.ended_at ?? new Date().toISOString()) - Date.parse(run.started_at)) / 1000));
  return seconds < 60 ? `${seconds} s` : seconds < 3600 ? `${Math.floor(seconds / 60)} min ${seconds % 60} s` : `${Math.floor(seconds / 3600)} h ${Math.floor(seconds % 3600 / 60)} min`;
};
const who = (row: { users?: { handle: string | null } | null }) => row.users?.handle ?? t('no nickname', 'bez nicku', 'sin apodo');

const statuses = () => ({
  running: t('running', 'trwa', 'en curso'), done: t('done', 'gotowe', 'terminada'),
  failed: t('failed', 'błąd', 'error'), stopped: t('stopped', 'przerwane', 'detenida'),
});
const kinds = (): Record<string, string> => ({
  cli_exit: t('CLI exit', 'Koniec CLI', 'Fin de CLI'), mcp_call: 'MCP', performance: t('Performance', 'Wydajność', 'Rendimiento'),
  agent_sub: t('Subagent', 'Podagent', 'Subagente'), subagent_failed: t('Subagent failed', 'Błąd podagenta', 'Fallo del subagente'),
  chat_issue: t('Mention in chat', 'Wzmianka o problemie', 'Mención en el chat'),
  post: t('Message', 'Wiadomość', 'Mensaje'), queued: t('Order', 'Zlecenie', 'Encargo'), launch: t('Start', 'Start', 'Inicio'), stage: t('Stage', 'Etap', 'Etapa'),
  flow: t('State', 'Stan', 'Estado'), agent_text: t('Answer', 'Odpowiedź', 'Respuesta'), agent_activity: t('Step', 'Krok', 'Paso'), agent_error: t('Error', 'Błąd', 'Error'),
  agent_usage: t('Tokens', 'Tokeny', 'Tokens'), agent_done: t('End', 'Koniec', 'Fin'), tool_failed: t('Tool failed', 'Nieudane narzędzie', 'Herramienta fallida'),
  start_failed: t('Did not start', 'Nie wystartował', 'No arrancó'), blocked: t('Command blocked', 'Zablokowane polecenie', 'Comando bloqueado'),
  command_failed: t('Koordo command failed', 'Błąd polecenia Koordo', 'Error de un comando de Koordo'), command_recovered: t('Koordo command works again', 'Polecenie Koordo znów działa', 'El comando de Koordo vuelve a funcionar'),
  verify: t('Checks', 'Sprawdzenia', 'Comprobaciones'), stopped: t('Stopped', 'Zatrzymano', 'Detenido'), dropped: t('Order dropped', 'Zlecenie przepadło', 'Encargo descartado'),
});
const BAD = ['agent_error', 'tool_failed', 'subagent_failed', 'start_failed', 'blocked', 'command_failed', 'dropped'];

type Order = { from: string; to: string; waits: string };
const orders = (event: SharedEvent) => (event.data.queue as Order[] | undefined ?? []).map((o) => `${o.from} → ${o.to}: ${o.waits}`).join('; ');

/** The part of an entry worth reading; the rest as short JSON, so a new kind of entry is never hidden. */
function said({ kind, data }: SharedEvent) {
  if (kind === 'agent_done' && data.summary && typeof data.summary === 'object') {
    const stats = data.summary as Record<string, unknown>;
    return [
      stats.first_answer_ms != null && `${t('First answer', 'Pierwsza odpowiedź', 'Primera respuesta')} ${Number(stats.first_answer_ms)} ms`,
      `${t('Longest gap', 'Najdłuższa przerwa', 'Pausa más larga')} ${Number(stats.longest_gap_ms)} ms`,
      `MCP ×${Number(stats.mcp_calls)}`, `${t('Images', 'Obrazy', 'Imágenes')} ×${Number(stats.images)}`,
    ].filter(Boolean).join(' · ');
  }
  if (kind === 'chat_issue' && Array.isArray(data.signals)) return data.signals.join(', ');
  if (kind === 'mcp_call') return [data.server, data.tool, data.status, data.duration_ms != null && `${data.duration_ms} ms`].filter(Boolean).join(' · ');
  if (kind === 'tool_failed' && data.subagent) return [data.subagent, data.step, data.why].filter(Boolean).join(' · ');
  if (kind === 'flow') return [orders({ data } as SharedEvent), (data.state as string[] | undefined)?.join(', ')].filter(Boolean).join(' · ') || t('nothing waits', 'nic nie czeka', 'nada en espera');
  if (kind === 'launch') return [`${data.from ?? '?'} → ${data.to ?? '?'}`, data.model, data.effort, data.review && 'review', data.resumed && 'resumed'].filter(Boolean).join(' · ');
  const text = [data.command, data.author, data.stage, data.text ?? data.why].filter(Boolean).join(': ');
  return text || (Object.keys(data).length ? JSON.stringify(data) : '');
}

function Task({ run }: { run: SharedRun }) {
  const [open, setOpen] = useState(false);
  const [events, setEvents] = useState<SharedEvent[]>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!open) return;
    let active = true;
    timeline(run).then((next) => active && (setEvents(next), setFailed(false)), () => active && setFailed(true));
    return () => { active = false; };
    // `run` is a new object after every refresh, so an open task follows the work
  }, [open, run]);
  const names = kinds();
  const stats = run.summary;
  const failures = Number(stats?.tool_failures ?? 0) + Number(stats?.sub_failures ?? 0);
  return <details className="issue tester-run" onToggle={(e) => setOpen(e.currentTarget.open)}>
    <summary>
      <b>{who(run)}</b> · {TITLES[run.agent as Tool] ?? run.agent} {run.model} · <span className={run.status}>{statuses()[run.status]}</span> · {lasted(run)}
      <small> {date(run.started_at)} · v{run.version}{run.revision && ` (${run.revision})`} · {run.os}</small>
      {stats && <small> · {Number(stats.steps) + Number(stats.sub_steps)} {t('steps', 'kroków', 'pasos')}
        {failures > 0 && ` · ${t('Failed steps', 'Błędy kroków', 'Fallos de pasos')} ${failures}`}
        {stats.chat_issues > 0 && ` · ${t('Mentions in chat', 'Wzmianki o problemach', 'Menciones en el chat')} ${Number(stats.chat_issues)}`}
        {stats.longest_repeat >= 4 && ` · ${t('Repeated step', 'Powtórzony krok', 'Paso repetido')} ×${Number(stats.longest_repeat)}`}
      </small>}
    </summary>
    {failed ? <p role="alert">{t('Could not load this task.', 'Nie udało się wczytać zadania.', 'No se pudo cargar la tarea.')}</p>
      : !events ? <p role="status">{t('Loading…', 'Wczytuję…', 'Cargando…')}</p>
      : <ol>{events.map((event, i) => <li key={i} className={BAD.includes(event.kind) ? 'bad' : undefined}>
        <time dateTime={event.at}>{clock(event.at)}</time><b>{names[event.kind] ?? event.kind}</b><span>{said(event)}</span>
      </li>)}</ol>}
  </details>;
}

export function TesterRuns({ round }: { round: number }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof sharedRuns>>>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    const load = () => void sharedRuns().then((next) => active && (setData(next), setFailed(false)), () => active && setFailed(true));
    load();
    const timer = setInterval(load, 15_000);
    return () => { active = false; clearInterval(timer); };
  }, [round]);
  return <>
    {failed && <p className="issue" role="alert">{t('Could not load the testers’ tasks.', 'Nie udało się wczytać zadań testerów.', 'No se pudieron cargar las tareas de los testers.')}</p>}
    {!data ? !failed && <p className="empty" role="status">{t('Loading…', 'Wczytuję…', 'Cargando…')}</p> : <>
      {data.waiting.map((flow) => <p key={flow.project_id} className="issue"><b>{who(flow)}</b> · {t('waiting since', 'czeka od', 'en espera desde')} {date(flow.at)}<br />{orders(flow)}</p>)}
      {!data.runs.length && <p className="issue">{t('No shared tasks yet. A tester turns sharing on in Settings → Account.', 'Brak udostępnionych zadań. Tester włącza udostępnianie w Ustawienia → Konto.', 'Aún no hay tareas compartidas. El tester activa esta opción en Ajustes → Cuenta.')}</p>}
      {data.runs.map((run) => <Task key={run.id} run={run} />)}
    </>}
  </>;
}
