// Pytanie o raporty o błędach: raz, a potem przełącznik w ustawieniach.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { account, subscribe } from './diagnostics.ts';
import { t } from './i18n.ts';
import { invoke } from '@tauri-apps/api/core';
import { available, consent, setConsent } from './reports.ts';

const what = () => t(
  'What goes out: the kind of error, the agent, the place in Koordo’s code, the Koordo version and the system. Never chats, code, project names or file paths. Reports go to Sentry.',
  'Co wychodzi: rodzaj błędu, agent, miejsce w kodzie Koordo, wersja Koordo i system. Nigdy rozmowy, kod, nazwy projektów ani ścieżki plików. Raporty trafiają do Sentry.',
  'Qué se envía: el tipo de error, el agente, el lugar en el código de Koordo, la versión de Koordo y el sistema. Nunca chats, código, nombres de proyectos ni rutas. Los informes van a Sentry.',
);

function Policy() {
  const url = t('https://koordo.dev/privacy#app', 'https://koordo.dev/pl/privacy#app', 'https://koordo.dev/es/privacy#app');
  return <a href={url} onClick={(e) => (e.preventDefault(), void invoke('open_url', { url }).catch(() => {}))}>{t('Privacy policy', 'Polityka prywatności', 'Política de privacidad')}</a>;
}

function useAvailable() {
  const [ready, setReady] = useState(false);
  useEffect(() => void available().then(setReady), []);
  return ready;
}

export function AskReports() {
  const owner = useSyncExternalStore(subscribe, tester);
  return owner ? <TesterAsk key={owner} /> : null;
}

const tester = () => account().tester ? account().owner : '';
function TesterAsk() {
  const ready = useAvailable();
  const [asked, setAsked] = useState(consent() !== undefined);
  if (!ready || asked) return null;
  const answer = (on: boolean) => (setConsent(on), setAsked(true));
  return (
    <div className="ask-reports" role="region" aria-label={t('Error reports', 'Raporty o błędach', 'Informes de errores')}>
      <b>{t('Send error reports automatically?', 'Wysyłać automatycznie raporty o błędach?', '¿Enviar informes de errores automáticamente?')}</b>
      <p>{t('They help fix Koordo. You can change this in the settings at any time.', 'Pomagają naprawiać Koordo. Możesz to zmienić w ustawieniach w każdej chwili.', 'Ayudan a mejorar Koordo. Puedes cambiarlo en los ajustes cuando quieras.')}</p>
      <p>{what()} <Policy /></p>
      <p>{t('If you are under 16, ask a parent first.', 'Jeśli nie masz 16 lat, najpierw zapytaj rodzica.', 'Si tienes menos de 16 años, pregunta antes a tus padres.')}</p>
      <footer>
        <button className="act" onClick={() => answer(false)}>{t('Don’t send', 'Nie wysyłaj', 'No enviar')}</button>
        <button className="act" onClick={() => answer(true)}>{t('Send reports', 'Wysyłaj raporty', 'Enviar informes')}</button>
      </footer>
    </div>
  );
}

export function ReportSwitch() {
  const owner = useSyncExternalStore(subscribe, tester);
  return owner ? <TesterSwitch key={owner} /> : null;
}

function TesterSwitch() {
  const ready = useAvailable();
  const [on, setOn] = useState(consent() === true);
  if (!ready) return null;
  return (
    <label className="row mcp">
      <div>
        <b>{t('Send error reports automatically', 'Wysyłaj raporty o błędach automatycznie', 'Enviar informes de errores automáticamente')}</b>
        <small>{what()} <Policy /></small>
      </div>
      <input type="checkbox" role="switch" checked={on} onChange={(e) => (setConsent(e.target.checked), setOn(e.target.checked))} />
    </label>
  );
}
