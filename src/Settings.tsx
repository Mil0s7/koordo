// Ustawienia programu: język i aktualizacja z GitHuba.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { lang, switchLang, t, type Lang } from './i18n.ts';

type Update = { current: string; news: string[] };

/** `busy`: ktoś pracuje, więc przeładowanie albo restart zgubiłyby tę pracę. */
export function Settings({ busy, close }: { busy: boolean; close: () => void }) {
  const [update, setUpdate] = useState<Update>();
  const [status, setStatus] = useState('');
  const [working, setWorking] = useState(false);

  const run = (message: string, action: () => Promise<void>) => {
    setWorking(true);
    setStatus(message);
    action()
      .catch((error) => setStatus(String(error)))
      .finally(() => setWorking(false));
  };
  const check = () =>
    run(t('Checking…', 'Sprawdzam…'), async () => {
      const found = await invoke<Update>('update_check');
      setUpdate(found);
      setStatus(found.news.length ? '' : t('You have the latest version.', 'Masz najnowszą wersję.'));
    });
  const apply = () =>
    run(t('Downloading…', 'Pobieram…'), async () => {
      // w trybie dev program sam przeładuje zmienione pliki; zwykły zamknie się i przebuduje
      await invoke('update_apply');
      setUpdate(undefined);
      setStatus(t('Downloaded.', 'Pobrane.'));
    });
  useEffect(check, []);

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="window settings" role="dialog" aria-label={t('Settings', 'Ustawienia')} onKeyDown={(e) => e.key === 'Escape' && close()}>
        <h2>{t('Settings', 'Ustawienia')}</h2>
        <h3>{t('Language', 'Język')}</h3>
        <div className="choice">
          {(['en', 'pl'] as Lang[]).map((id) => (
            <button key={id} autoFocus={id === lang} className={id === lang ? 'on' : ''} disabled={busy && id !== lang} onClick={() => id !== lang && switchLang(id)}>
              {id === 'en' ? 'English' : 'Polski'}
            </button>
          ))}
        </div>
        <h3>
          {t('Updates', 'Aktualizacje')}
          {update && <small> · {update.current}</small>}
        </h3>
        {update && update.news.length > 0 && (
          <ul>
            {update.news.map((subject, i) => (
              <li key={i}>{subject}</li>
            ))}
          </ul>
        )}
        {status && <p>{status}</p>}
        {busy && <p>{t('Wait until the agents finish.', 'Poczekaj, aż agenci skończą.')}</p>}
        <div className="buttons">
          <button onClick={close}>{t('Close', 'Zamknij')}</button>
          {update?.news.length ? (
            <button className="primary" disabled={busy || working} onClick={apply}>
              {t('Update and restart', 'Zaktualizuj i uruchom ponownie')}
            </button>
          ) : (
            <button className="primary" disabled={working} onClick={check}>
              {t('Check for updates', 'Sprawdź aktualizacje')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
