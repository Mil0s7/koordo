// Ustawienia programu: język i aktualizacja z GitHuba.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { lang, switchLang, t, type Lang } from './i18n.ts';
import * as remote from './remote.ts';

type Update = { current: string; news: string[] };

/** Logowanie na konto Supabase i udostępnianie czatu przeglądarce. */
function RemoteWork() {
  const r = remote.useRemote();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const go = (action: () => Promise<string | void>) => {
    setBusy(true);
    setMessage('');
    action()
      .then((text) => text && setMessage(text))
      .catch((error) => setMessage(String(error.message ?? error)))
      .finally(() => setBusy(false));
  };
  if (!r.config) return <p>{t('Not available: remote.json is missing next to koordo.json.', 'Niedostępne: brakuje pliku remote.json obok koordo.json.')}</p>;
  if (!r.email)
    return (
      <>
        <input type="email" aria-label="E-mail" placeholder="E-mail" value={email} onChange={(e) => setEmail(e.target.value)} />
        <input type="password" aria-label={t('Password', 'Hasło')} placeholder={t('Password', 'Hasło')} value={password} onChange={(e) => setPassword(e.target.value)} />
        {message && <p>{message}</p>}
        <div className="buttons">
          <button disabled={busy || !email || !password} onClick={() => go(() => remote.signUp(email, password).then((now) => (now ? undefined : t('Check your e-mail to confirm the account.', 'Sprawdź e-mail, żeby potwierdzić konto.'))))}>
            {t('Create account', 'Załóż konto')}
          </button>
          <button className="primary" disabled={busy || !email || !password} onClick={() => go(() => remote.signIn(email, password))}>
            {t('Sign in', 'Zaloguj')}
          </button>
        </div>
      </>
    );
  const state = { off: t('Off', 'Wyłączone'), connecting: t('Connecting…', 'Łączę…'), online: t('Online. Open the site and sign in with this account.', 'Połączono. Otwórz stronę i zaloguj się tym kontem.'), error: `${t('Error', 'Błąd')}: ${r.error}` }[r.state];
  return (
    <>
      <p>{t('Signed in as', 'Zalogowano jako')} {r.email}</p>
      <label className="choice">
        <input type="checkbox" checked={r.share} onChange={(e) => remote.setShare(e.target.checked)} /> {t('Let my browser see this chat', 'Pokazuj ten czat w mojej przeglądarce')}
      </label>
      <p>{state}</p>
      <div className="buttons">
        <button onClick={() => void remote.signOut()}>{t('Sign out', 'Wyloguj')}</button>
      </div>
    </>
  );
}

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
        <h3>{t('Remote work', 'Praca zdalna')}</h3>
        <RemoteWork />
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
