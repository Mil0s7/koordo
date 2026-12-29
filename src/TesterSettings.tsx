import { useEffect, useSyncExternalStore } from 'react';
import { enable, refreshTester, snapshot, subscribe } from './diagnostics.ts';
import { t } from './i18n.ts';

export function TesterSettings() {
  const { tester, enabled, pending, last, retry } = useSyncExternalStore(subscribe, snapshot);
  useEffect(() => { void refreshTester(); }, []);
  if (!tester) return null;
  return <>
    <label className="row mcp">
      <div>
        <b>{t('Tester · Send integration diagnostics', 'Tester · Wysyłaj diagnostykę integracji', 'Tester · Enviar diagnóstico de integraciones')}</b>
        <small>{t(
          'While Koordo runs, sends operation, result, duration, error display status, app version and OS to Koordo in Supabase every minute. Linked to your account for 14 days. No messages, code or credentials.',
          'Podczas pracy Koordo co minutę wysyła do Supabase nazwę operacji, wynik, czas trwania, informację o wyświetleniu błędu, wersję aplikacji i system. Dane są przypisane do konta przez 14 dni. Bez treści komunikatów, kodu i danych logowania.',
          'Cada minuto Koordo envía a Supabase la operación, el resultado, la duración, si se mostró el error, la versión y el sistema. Datos asociados a tu cuenta durante 14 días. Sin mensajes, código ni credenciales.'
        )}</small>
      </div>
      <input type="checkbox" role="switch" checked={enabled} onChange={e => enable(e.target.checked)} />
    </label>
    {enabled && <details className="note">
      <summary>{retry ? t('Retrying', 'Ponawiam wysyłkę', 'Reintentando') : t('Pending', 'W kolejce', 'Pendientes')} ({pending}) · {t('Preview last event', 'Podgląd ostatniego zdarzenia', 'Ver último evento')}</summary>
      <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{last ? JSON.stringify(last, null, 2) : '—'}</pre>
    </details>}
  </>;
}
