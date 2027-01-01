import { useEffect, useState, useSyncExternalStore } from 'react';
import { AdminReport, FeedbackForm } from './ChatReport.tsx';
import { enable, refreshTester, snapshot, subscribe } from './diagnostics.ts';
import { t } from './i18n.ts';
import * as work from './workLog.ts';

export function TesterSettings() {
  const { tester, enabled, pending, last, retry } = useSyncExternalStore(subscribe, snapshot);
  useEffect(() => { void refreshTester(); }, []);
  const sharing = useSyncExternalStore(work.subscribe, work.snapshot);
  const [busy, setBusy] = useState(false);
  if (!tester) return null;
  return <>
    <label className="row mcp">
      <div>
        <b>{t('Help improve Koordo', 'Pomóż ulepszać Koordo', 'Ayuda a mejorar Koordo')}</b>
        <small>{t(
          'Sends integration results and chat task statistics: times, model, tokens and errors. No chat text, code or credentials.',
          'Wysyła wyniki integracji i statystyki zadań z czatu: czasy, model, tokeny i błędy. Bez treści rozmów, kodu i danych logowania.',
          'Envía resultados de integraciones y estadísticas de tareas del chat: tiempos, modelo, tokens y errores. Sin texto del chat, código ni credenciales.'
        )}</small>
      </div>
      <input type="checkbox" role="switch" checked={enabled} onChange={e => enable(e.target.checked)} />
    </label>
    <label className="row mcp">
      <div>
        <b>{t('Share my work with chat text', 'Udostępniaj przebieg pracy z treścią czatu', 'Compartir mi trabajo con el texto del chat')}</b>
        <small>{t(
          'Koordo’s authors see your messages, the agents’ answers and steps, errors and what tasks wait for. From now on, in all projects.',
          'Autorzy Koordo widzą Twoje wiadomości, odpowiedzi i kroki agentów, błędy oraz to, na co czekają zadania. Od tej chwili, we wszystkich projektach.',
          'Los autores de Koordo ven tus mensajes, las respuestas y los pasos de los agentes, los errores y qué esperan las tareas. Desde ahora, en todos los proyectos.'
        )}</small>
        {(sharing.state === 'removing' || sharing.failed || sharing.skipped > 0) && <small role="status">{
          sharing.state === 'removing' ? t('Nothing more is sent. Deleting the data from the server…', 'Nic więcej nie wysyłamy. Usuwam dane z serwera…', 'Ya no se envía nada. Eliminando los datos del servidor…')
          : sharing.failed ? sharing.state === 'on' ? t('Could not send. Trying again.', 'Nie udało się wysłać. Ponawiam.', 'No se pudo enviar. Reintentando.') : t('Could not turn sharing on. Try again.', 'Nie udało się włączyć. Spróbuj ponownie.', 'No se pudo activar. Inténtalo de nuevo.')
          : `${t('Entries rejected by the server', 'Wpisy odrzucone przez serwer', 'Entradas rechazadas por el servidor')}: ${sharing.skipped}`
        }</small>}
      </div>
      <input type="checkbox" role="switch" checked={sharing.state === 'on'} disabled={busy || sharing.state === 'removing'} onChange={e => { setBusy(true); void work.share(e.target.checked).finally(() => setBusy(false)); }} />
    </label>
    {sharing.state === 'on' && <label className="row mcp">
      <div>
        <b>{t('Share app performance', 'Udostępniaj pomiary wydajności', 'Compartir rendimiento de la aplicación')}</b>
        <small>{t(
          'Sends CLI versions, backend CPU and memory where available, slowest command and counts of delays, errors, retries, handovers and clicks. No button text or keystrokes. Turn off work sharing to delete saved measurements.',
          'Wysyła wersje CLI, dostępne pomiary CPU i pamięci procesu Koordo, najwolniejsze polecenie oraz liczbę opóźnień, błędów, ponowień, przekazań i kliknięć. Bez treści przycisków i wpisywanych znaków. Wyłącz udostępnianie pracy, aby usunąć zapisane pomiary.',
          'Envía versiones de CLI, CPU y memoria del proceso si están disponibles, el comando más lento y recuentos de retrasos, errores, reintentos, traspasos y clics. Sin texto de botones ni pulsaciones. Desactiva compartir el trabajo para borrar las mediciones.'
        )}</small>
      </div>
      <input type="checkbox" role="switch" checked={!!sharing.performanceOwner} onChange={e => work.enablePerformance(e.target.checked)} />
    </label>}
    <details className="note">
      <summary>{t('What sharing covers', 'Co obejmuje udostępnianie', 'Qué incluye compartir')}</summary>
      <p>{t('Not sent: project files, .env files, project memory and earlier chats. Agents’ answers, steps and errors can quote code or file names.', 'Nie wysyłamy plików projektu, plików .env, pamięci projektu ani wcześniejszych rozmów. Odpowiedzi, kroki i błędy agentów mogą cytować kod lub nazwy plików.', 'No se envían archivos del proyecto, archivos .env, la memoria del proyecto ni chats anteriores. Las respuestas, los pasos y los errores pueden citar código o nombres de archivos.')}</p>
      <p>{t('Passwords and keys are cut out, but no filter catches everything. Do not paste them into the chat.', 'Hasła i klucze są wycinane, ale żaden filtr nie złapie wszystkiego. Nie wklejaj ich na czat.', 'Las contraseñas y claves se eliminan, pero ningún filtro lo detecta todo. No las pegues en el chat.')}</p>
      <p>{t('Data is deleted after 14 days, or at once when you turn sharing off. If you are under 16, ask a parent for consent first.', 'Dane znikają po 14 dniach albo od razu po wyłączeniu. Jeśli nie masz 16 lat, najpierw poproś rodzica o zgodę.', 'Los datos se eliminan a los 14 días o al desactivar esta opción. Si tienes menos de 16 años, pide antes permiso a tus padres.')}</p>
    </details>
    {enabled && <FeedbackForm />}
    <AdminReport />
    <details className="note">
      <summary>{t('What is sent', 'Co wysyłamy', 'Qué se envía')}{enabled && ` · ${retry ? t('retrying', 'ponawiam wysyłkę', 'reintentando') : t('queued', 'w kolejce', 'en cola')}: ${pending}`}</summary>
      <p>{t('Sent to Koordo in Supabase every minute while the app runs. Linked to your account for 14 days.', 'Dane trafiają co minutę do Koordo w Supabase, gdy aplikacja działa. Są przypisane do konta przez 14 dni.', 'Se envía cada minuto a Koordo en Supabase mientras la app está abierta. Vinculado a tu cuenta durante 14 días.')}</p>
      <p><b>{t('Integrations', 'Integracje', 'Integraciones')}:</b> {t('operation, result, duration, whether the error was shown, app version, system.', 'operacja, wynik, czas trwania, informacja o wyświetleniu błędu, wersja aplikacji, system.', 'operación, resultado, duración, si se mostró el error, versión, sistema.')}</p>
      <p><b>{t('Chat', 'Czat', 'Chat')}:</b> {t('service, agent, model, effort, solo or team, whether the chat was resumed, times, tokens, step count, card presence, signals (e.g. repeated request), app version. Local models only as “local”.', 'usługa, agent, model, wysiłek, solo lub zespół, wznowienie rozmowy, czasy, tokeny, liczba kroków, obecność karty, sygnały (np. powtórzona prośba), wersja aplikacji. Modele lokalne tylko jako „local”.', 'servicio, agente, modelo, esfuerzo, solo o equipo, si se reanudó el chat, tiempos, tokens, número de pasos, presencia de tarjeta, señales (p. ej. solicitud repetida), versión. Los modelos locales solo como «local».')}</p>
      {last && <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{JSON.stringify(last, null, 2)}</pre>}
    </details>
  </>;
}
