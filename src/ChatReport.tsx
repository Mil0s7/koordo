import { useEffect, useState } from 'react';
import { feedback, services, type Feedback } from './chatInsights.ts';
import { adminReport, type ReportRow } from './diagnostics.ts';
import { t } from './i18n.ts';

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

export function AdminReport() {
  const [rows, setRows] = useState<ReportRow[]>();
  const [failed, setFailed] = useState(false);
  const load = () => { setFailed(false); void adminReport().then(setRows).catch(() => setFailed(true)); };
  useEffect(load, []);
  if (!rows && !failed) return null;
  const names = labels();
  return <details className="note">
    <summary>{t('Admin · Chat signals, last 7 days', 'Admin · Sygnały z czatu z 7 dni', 'Admin · Señales del chat de 7 días')}</summary>
    <p>{t('Counts by app version and service. Signals can overlap and need review.', 'Liczby według wersji i usługi. Jedno zadanie może dać kilka sygnałów. Każdy wymaga weryfikacji.', 'Recuentos por versión y servicio. Las señales pueden coincidir y requieren revisión.')}</p>
    <button className="act" onClick={load}>{t('Refresh', 'Odśwież', 'Actualizar')}</button>
    {failed && <p>{t('Report unavailable', 'Raport niedostępny', 'Informe no disponible')}</p>}
    {rows?.length === 0 && <p>{t('No signals yet', 'Brak sygnałów', 'Sin señales')}</p>}
    {rows?.map(r => <p key={[r.version,r.service,r.signal].join('/')}>
      <b>{r.version} · {r.service} · {r.hits}{!r.signal.startsWith('feedback_') && ' / ' + r.runs}</b>
      {' '}{names[r.signal as keyof typeof names] ?? r.signal}
    </p>)}
  </details>;
}
