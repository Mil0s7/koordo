import { useEffect, useState } from 'react';
import { feedback, services, type Feedback } from './chatInsights.ts';
import { adminReport, usageReport, type ReportRow, type UsageRow } from './diagnostics.ts';
import { lang, t } from './i18n.ts';
import { TITLES, type Tool } from './state.ts';
import { compact } from './tokens.ts';

export const reasonLabels = (): Record<string, string> => ({
  error: t('Unknown cause', 'Nieznana przyczyna', 'Causa desconocida'),
  session_busy: t('Session already in use', 'Sesja jest już zajęta', 'Sesión en uso'),
  model: t('Model unavailable', 'Model niedostępny', 'Modelo no disponible'),
  auth: t('Authentication failed', 'Błąd uwierzytelnienia', 'Error de autenticación'),
  permission: t('Access denied', 'Brak uprawnień', 'Acceso denegado'),
  limit: t('Usage limit', 'Wyczerpany limit', 'Límite de uso'),
  timeout: t('Timed out', 'Przekroczony czas oczekiwania', 'Tiempo de espera agotado'),
  network: t('Network error', 'Błąd sieci', 'Error de red'),
  service: t('Service error', 'Błąd usługi', 'Error del servicio'),
  cli: t('CLI process failed', 'Błąd procesu CLI', 'Error del proceso CLI'),
  build_config: t('Netlify build configuration', 'Konfiguracja kompilacji Netlify', 'Configuración de compilación de Netlify'),
  github_link: t('GitHub account link', 'Powiązanie konta GitHub', 'Vinculación de GitHub'),
});

const labels = () => ({
  feedback_steps: t('Missing steps', 'Brakuje kroków', 'Faltan pasos'),
  feedback_card: t('Needs a visual card', 'Przydałaby się karta graficzna', 'Falta una tarjeta visual'),
  feedback_confusing: t('Unclear instructions', 'Niejasne instrukcje', 'Instrucciones poco claras'),
  feedback_missing: t('Missing feature', 'Brakuje funkcji', 'Falta una función'),
  feedback_slow: t('Too slow', 'Działa za wolno', 'Demasiado lento'),
  no_card: t('Instructions without a matching card · consider a wizard', 'Instrukcje bez pasującej karty · rozważ kreator', 'Instrucciones sin tarjeta · evaluar asistente'),
  manual_steps: t('3+ numbered steps', 'Co najmniej 3 numerowane kroki', '3 o más pasos numerados'),
  commands: t('Shell commands in answer', 'Komendy w odpowiedzi', 'Comandos en la respuesta'),
  repeat: t('Repeated request', 'Powtórzona prośba', 'Solicitud repetida'),
  next_step: t('Asked what comes next · check the next action', 'Pytanie o kolejny krok · sprawdź, czy widać przycisk kontynuacji', 'Pregunta por el siguiente paso · revisar la acción siguiente'),
  negative: t('Reported unresolved issue', 'Zgłoszenie, że nadal nie działa', 'Problema sin resolver'),
  feature_request: t('Possible feature request', 'Możliwa prośba o funkcję', 'Posible solicitud de función'),
  slow_start: t('15 s without first update', '15 s bez pierwszej aktualizacji', '15 s sin primera actualización'),
  no_activity: t('30 s or more without activity events · check progress UI', 'Co najmniej 30 s bez zdarzeń aktywności · sprawdź wskaźnik postępu', '30 s o más sin actividad · revisar el progreso'),
  no_answer: t('No final text', 'Brak tekstu odpowiedzi', 'Sin respuesta escrita'),
  long_answer: t('Long answer', 'Długa odpowiedź', 'Respuesta larga'),
  terminal: t('Terminal activity', 'Aktywność terminala', 'Actividad de terminal'),
  agent_error: t('Agent error', 'Błąd agenta', 'Error del agente'),
  interrupted: t('Run ended before completion', 'Przerwane zadanie', 'Tarea interrumpida'),
});

export function FeedbackForm() {
  const [service, setService] = useState<typeof services[number]>('general');
  const [issue, setIssue] = useState<Feedback>('feedback_steps');
  const [sent, setSent] = useState(false);
  return <details className="note">
    <summary>{t('Flag a problem', 'Zgłoś uwagę do testów', 'Indicar un problema')}</summary>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBlock: 8 }}>
      <select aria-label={t('Service', 'Usługa', 'Servicio')} value={service} onChange={e => { setService(e.target.value as typeof service); setSent(false); }}>
        {services.map(s => <option key={s} value={s}>{s === 'general' ? t('General', 'Ogólne', 'General') : s === 'cloud' ? 'Cloudflare' : s}</option>)}
      </select>
      <select aria-label={t('Problem', 'Problem', 'Problema')} value={issue} onChange={e => { setIssue(e.target.value as Feedback); setSent(false); }}>
        {Object.entries(labels()).filter(([k]) => k.startsWith('feedback_')).map(([k,v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      <button className="act" disabled={sent} onClick={() => { feedback(service, issue); setSent(true); }}>
        {sent ? t('Queued', 'Dodano do kolejki', 'En cola') : t('Submit', 'Zgłoś', 'Enviar')}
      </button>
    </div>
  </details>;
}

const seconds = (ms: number | null) => ms === null ? '—' : new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }).format(ms / 1000) + ' s';
const amount = (n: number | null) => n === null ? '—' : compact(n);

/** Speed and tokens per app version and agent. */
function UsageReport({ rows }: { rows: UsageRow[] }) {
  return <>
    <h4>{t('Time and tokens', 'Czas i tokeny', 'Tiempo y tokens')}</h4>
    <small>{t('Median per task, without subagents.', 'Mediana na zadanie, bez podagentów.', 'Mediana por tarea, sin subagentes.')}</small>
    {rows.length === 0 && <p>{t('No tasks yet', 'Brak zadań', 'Sin tareas')}</p>}
    {rows.map(r => <p key={r.version + '/' + r.agent}>
      <b>{r.version} · {TITLES[r.agent as Tool] ?? r.agent} · {t('tasks', 'zadania', 'tareas')}: {r.runs}</b><br />
      {t('Time', 'Czas', 'Tiempo')}: {seconds(r.median_ms)} · {t('slowest 10%', 'najwolniejsze 10%', '10% más lento')}: {seconds(r.p90_ms)} · {t('agent start', 'start agenta', 'inicio del agente')}: {seconds(r.start_ms)}<br />
      {t('Tokens', 'Tokeny', 'Tokens')}: {amount(r.total)} · {t('top 10%', 'największe 10%', '10% mayor')}: {amount(r.p90_total)} · {t('input', 'wejście', 'entrada')} {amount(r.input)} · {t('cache read', 'odczyt z cache', 'lectura de caché')} {amount(r.read)} · {t('cache write', 'zapis do cache', 'escritura en caché')} {amount(r.written)} · {t('output', 'wyjście', 'salida')} {amount(r.output)} ({t('measured', 'zmierzone', 'medidas')}: {r.measured})
    </p>)}
  </>;
}

export function AdminReport() {
  const [rows, setRows] = useState<ReportRow[]>();
  const [usage, setUsage] = useState<UsageRow[]>();
  const [failed, setFailed] = useState(false);
  const load = () => {
    setFailed(false);
    void adminReport().then(async (next) => { setRows(next); if (next) setUsage(await usageReport()); }).catch(() => setFailed(true));
  };
  useEffect(load, []);
  if (!rows && !failed) return null;
  const names = labels();
  return <details className="note">
    <summary>{t('Admin · Last 7 days', 'Admin · Ostatnie 7 dni', 'Admin · Últimos 7 días')}</summary>
    <button className="act" onClick={load}>{t('Refresh', 'Odśwież', 'Actualizar')}</button>
    {failed && <p>{t('Report unavailable', 'Raport niedostępny', 'Informe no disponible')}</p>}
    {usage && <UsageReport rows={usage} />}
    <h4>{t('Chat signals', 'Sygnały z czatu', 'Señales del chat')}</h4>
    <small>{t('Hits / tasks. One task can give several signals.', 'Trafienia / zadania. Jedno zadanie może dać kilka sygnałów.', 'Casos / tareas. Una tarea puede dar varias señales.')}</small>
    {rows?.length === 0 && <p>{t('No signals yet', 'Brak sygnałów', 'Sin señales')}</p>}
    {rows?.map(r => <p key={[r.version,r.service,r.signal].join('/')}>
      <b>{r.version} · {r.service} · {r.hits}{!r.signal.startsWith('feedback_') && ' / ' + r.runs}</b>
      {' '}{r.signal.startsWith('cause_') ? reasonLabels()[r.signal.slice(6)] : names[r.signal as keyof typeof names] ?? r.signal}
    </p>)}
  </details>;
}
