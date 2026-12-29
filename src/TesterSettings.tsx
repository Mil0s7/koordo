import { useEffect, useSyncExternalStore } from 'react';
import { AdminReport, FeedbackForm } from './ChatReport.tsx';
import { enable, refreshTester, snapshot, subscribe } from './diagnostics.ts';
import { t } from './i18n.ts';

export function TesterSettings() {
  const { tester, enabled, pending, last, retry } = useSyncExternalStore(subscribe, snapshot);
  useEffect(() => { void refreshTester(); }, []);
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
