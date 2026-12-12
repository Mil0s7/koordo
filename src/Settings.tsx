// Ustawienia programu: język i aktualizacja z GitHuba.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { Avatar } from './Chat.tsx';
import { lang, switchLang, t, type Lang } from './i18n.ts';
import logo from './logos/logo.png';
import * as remote from './remote.ts';
import { hourFormat, setHourFormat, TITLES, type Cli, type HourFormat, type Tool } from './state.ts';

type Update = { current: string; news: string[] };

const LANG_NAMES: Record<Lang, string> = { en: 'English', pl: 'Polski' };

/** Flaga języka jako SVG, bo Windows nie rysuje emoji flag. */
function LangFlag({ id }: { id: Lang }) {
  return (
    <svg className="flag" viewBox="0 0 60 30" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {id === 'en' ? (
        <>
          <rect width="60" height="30" fill="#012169" />
          <path d="M0 0l60 30M60 0L0 30" stroke="#fff" strokeWidth="6" />
          <path d="M0 0l60 30M60 0L0 30" stroke="#c8102e" strokeWidth="4" />
          <path d="M30 0v30M0 15h60" stroke="#fff" strokeWidth="10" />
          <path d="M30 0v30M0 15h60" stroke="#c8102e" strokeWidth="6" />
        </>
      ) : (
        <>
          <rect width="60" height="15" fill="#fff" />
          <rect y="15" width="60" height="15" fill="#dc143c" />
        </>
      )}
    </svg>
  );
}

/** Logowanie na konto Supabase i udostępnianie czatu przeglądarce; jedyne miejsce logowania, patrz `RemoteLogin`. */
function RemoteWork() {
  const r = remote.useRemote();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [up, setUp] = useState(false);
  const [show, setShow] = useState(false);
  const go = (action: () => Promise<string | void>) => {
    setBusy(true);
    setMessage('');
    action()
      .then((text) => text && setMessage(text))
      .catch((error) => setMessage(String(error.message ?? error)))
      .finally(() => setBusy(false));
  };
  if (!r.email) {
    const eye = show ? (
      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24M1 1l22 22" />
    ) : (
      <>
        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
        <circle cx="12" cy="12" r="3" />
      </>
    );
    const submit = (e: React.FormEvent) => {
      e.preventDefault();
      go(() =>
        up
          ? remote.signUp(email, password).then((now) => (now ? undefined : t('Check your e-mail to confirm the account.', 'Sprawdź e-mail, żeby potwierdzić konto.')))
          : remote.signIn(email, password),
      );
    };
    return (
      <form className="login" onSubmit={submit}>
        <img src={logo} alt="" />
        <h2>{up ? t('Create an account', 'Załóż konto') : t('Welcome back!', 'Witaj ponownie!')}</h2>
        <p className="sub">{up ? t('One account for the app and your browser.', 'Jedno konto dla aplikacji i przeglądarki.') : t('Sign in to chat with Koordo from anywhere.', 'Zaloguj się, żeby rozmawiać z Koordo z dowolnego miejsca.')}</p>
        <label>
          <span>E-mail <i>*</i></span>
          <input type="email" autoFocus required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          <span>{t('Password', 'Hasło')} <i>*</i></span>
          <div className="secret">
            <input type={show ? 'text' : 'password'} required value={password} onChange={(e) => setPassword(e.target.value)} />
            <button type="button" aria-label={show ? t('Hide password', 'Ukryj hasło') : t('Show password', 'Pokaż hasło')} onClick={() => setShow(!show)}>
              <svg viewBox="0 0 24 24">{eye}</svg>
            </button>
          </div>
        </label>
        {message && <p className="message">{message}</p>}
        <button className="submit" disabled={busy || !email || !password}>{up ? t('Create account', 'Załóż konto') : t('Sign in', 'Zaloguj się')}</button>
        <p className="switch">
          {up ? t('Already have an account?', 'Masz już konto?') : t('Need an account?', 'Potrzebujesz konta?')}{' '}
          <button type="button" onClick={() => { setUp(!up); setMessage(''); }}>{up ? t('Sign in', 'Zaloguj się') : t('Register', 'Zarejestruj się')}</button>
        </p>
      </form>
    );
  }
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

/** Samo logowanie do pracy zdalnej, otwierane z karty telefonu; po zalogowaniu pokazuje stan konta. */
export function RemoteLogin({ close }: { close: () => void }) {
  const r = remote.useRemote();
  // bez konta okno to sam formularz (zamknięcie: Escape albo kliknięcie obok); z kontem stan i przycisk „Zamknij”
  const form = r.config && !r.email;
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="window settings" role="dialog" aria-label={t('Remote work', 'Praca zdalna')} onKeyDown={(e) => e.key === 'Escape' && close()}>
        {!form && <h2>{t('Remote work online', 'Praca zdalna online')}</h2>}
        {r.config ? <RemoteWork /> : <p>{t('Remote work is not set up in this build.', 'Praca zdalna nie jest skonfigurowana w tej wersji.')}</p>}
        {!form && (
          <div className="buttons">
            <button autoFocus onClick={close}>{t('Close', 'Zamknij')}</button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Karta nowej wersji Koordo: sprawdza przy starcie i co godzinę, aktualizuje jednym kliknięciem. */
export function AppToast({ busy }: { busy: boolean }) {
  const [news, setNews] = useState<string[]>([]);
  const [closed, setClosed] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const check = () => invoke<Update>('update_check').then((found) => setNews(found.news)).catch((e) => console.error(e));
    void check();
    const timer = setInterval(check, 3_600_000);
    return () => clearInterval(timer);
  }, []);
  // zamknięta karta wraca dopiero, gdy pojawi się coś nowszego
  if (!news.length || closed === news[0]) return null;
  const apply = () => {
    setWorking(true);
    setError('');
    invoke('update_apply')
      .then(() => setNews([]))
      .catch((e) => setError(String(e)))
      .finally(() => setWorking(false));
  };
  return (
    <div className="toast">
      <img src={logo} width={40} height={40} alt="" />
      <div>
        <b>Koordo</b>
        <span>{error ? t('Could not update', 'Nie udało się zaktualizować') : t('Update available', 'Dostępna aktualizacja')}</span>
        {error && <em>{error}</em>}
        <footer>
          <code title={news.join('\n')}>{news[0].startsWith('Koordo ') ? `v${news[0].slice(7)}` : `${t('changes', 'zmiany')}: ${news.length}`}</code>
          <button className="go" disabled={busy || working} title={busy ? t('Wait until the agents finish.', 'Poczekaj, aż agenci skończą.') : undefined} onClick={apply}>
            {working ? t('Updating…', 'Aktualizuję…') : navigator.userAgent.includes('Windows') ? t('Update and restart', 'Zaktualizuj i uruchom ponownie') : t('Download', 'Pobierz')}
          </button>
        </footer>
      </div>
      <button className="x" aria-label={t('Close', 'Zamknij')} onClick={() => setClosed(news[0])}>
        <svg viewBox="0 0 24 24">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  );
}

/** Karty w prawym górnym rogu, po jednej na agenta z nowszą wersją (układ z Bociana). Zamknięta wraca po ponownym uruchomieniu. */
export function CliToasts({ busy, clis, updateCli }: { busy: boolean; clis?: Cli[]; updateCli: (tool: Tool) => Promise<void> }) {
  const [closed, setClosed] = useState<Tool[]>([]);
  const [done, setDone] = useState<Tool[]>([]);
  const [working, setWorking] = useState<Tool>();
  const [error, setError] = useState<{ tool: Tool; text: string }>();
  const shown = clis?.filter((c) => (c.newer || done.includes(c.tool)) && !closed.includes(c.tool)) ?? [];
  const update = (tool: Tool) => {
    setWorking(tool);
    setError(undefined);
    updateCli(tool)
      .then(() => setDone((list) => [...list, tool]))
      .catch((e) => setError({ tool, text: String(e) }))
      .finally(() => setWorking(undefined));
  };
  return (
    <>
      {shown.map((c) => {
        const failed = error?.tool === c.tool;
        const title = !c.newer
          ? t('Updated', 'Zaktualizowano')
          : failed
            ? t('Could not update', 'Nie udało się zaktualizować')
            : t('Update available', 'Dostępna aktualizacja');
        return (
          <div className="toast" key={c.tool}>
            <Avatar name={TITLES[c.tool]} color="" tool={c.tool} size={40} />
            <div>
              <b>{TITLES[c.tool]}</b>
              <span>{title}</span>
              {failed && <em>{error.text}</em>}
              <footer>
              <code>{c.newer ? `v${c.current} → v${c.newer}` : `v${c.current}`}</code>
              {c.newer ? (
                <button
                  className="go"
                  disabled={busy || !!working}
                  title={busy ? t('Wait until the agents finish.', 'Poczekaj, aż agenci skończą.') : undefined}
                  onClick={() => update(c.tool)}
                >
                  {working === c.tool ? t('Updating…', 'Aktualizuję…') : failed ? t('Try again', 'Ponów') : t('Update', 'Zaktualizuj')}
                </button>
              ) : (
                <strong>✓ {t('Done', 'Gotowe')}</strong>
              )}
              </footer>
            </div>
            <button className="x" aria-label={t('Close', 'Zamknij')} onClick={() => setClosed((list) => [...list, c.tool])}>
              <svg viewBox="0 0 24 24">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
        );
      })}
    </>
  );
}

/** `busy`: ktoś pracuje, więc przeładowanie albo restart zgubiłyby tę pracę. */
export function Settings({ busy, clis, checkClis, updateCli, close }: { busy: boolean; clis?: Cli[]; checkClis: () => Promise<void>; updateCli: (tool: Tool) => Promise<void>; close: () => void }) {
  const [update, setUpdate] = useState<Update>();
  const [status, setStatus] = useState('');
  const [working, setWorking] = useState(false);
  const [format, setFormat] = useState<HourFormat>(hourFormat);
  const [page, setPage] = useState<'general' | 'updates'>('general');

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

  const pages = [['general', t('Language & time', 'Język i czas')], ['updates', t('Updates', 'Aktualizacje')]] as const;
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="window prefs" role="dialog" aria-label={t('Settings', 'Ustawienia')} onKeyDown={(e) => e.key === 'Escape' && close()}>
        <nav>
          <h3>{t('Settings', 'Ustawienia')}</h3>
          {pages.map(([id, label]) => (
            <button key={id} className={id === page ? 'on' : ''} onClick={() => setPage(id)}>
              {label}
            </button>
          ))}
        </nav>
        <div className="page">
          <header>
            <span>{pages.find(([id]) => id === page)![1]}</span>
            <button className="x" autoFocus aria-label={t('Close', 'Zamknij')} onClick={close}>
              <svg viewBox="0 0 24 24">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </header>
          <div className="scroll">
            <div className="inner">
              {page === 'general' && (
                <>
                <div className="row lang">
                  <div>
                    <b>{t('Language', 'Język')}</b>
                    <small>{t('Language of the app and of the messages it writes.', 'Język aplikacji i komunikatów, które pisze.')}</small>
                  </div>
                  <details className="lang-select">
                    <summary aria-label={t('Choose language', 'Wybierz język')}>
                      <LangFlag id={lang} />
                      <span>{LANG_NAMES[lang]}</span>
                      <span className="arrow">▾</span>
                    </summary>
                    <div className="options">
                      {(['en', 'pl'] as Lang[]).map((id) => (
                        <button key={id} type="button" disabled={busy && id !== lang} onClick={() => id !== lang && switchLang(id)}>
                          <LangFlag id={id} />
                          <span>{LANG_NAMES[id]}</span>
                          {id === lang && <span className="checkmark">✓</span>}
                        </button>
                      ))}
                    </div>
                  </details>
                </div>
                <div className="row lang">
                  <div>
                    <b>{t('Time format', 'Format czasu')}</b>
                    <small>{t('How times are shown in messages.', 'Jak pokazywać godziny w wiadomościach.')}</small>
                  </div>
                  <div className="radios" role="radiogroup" aria-label={t('Time format', 'Format czasu')}>
                    {([['auto', t('Automatic', 'Automatyczny')], ['12', t('12-hour', '12-godzinny')], ['24', t('24-hour', '24-godzinny')]] as [HourFormat, string][]).map(([id, label]) => (
                      <label key={id}>
                        <input
                          type="radio"
                          name="hour-format"
                          checked={id === format}
                          onChange={() => {
                            setHourFormat(id);
                            setFormat(id);
                          }}
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                </div>
                </>
              )}
              {page === 'updates' && (
                <>
                  <div className="row">
                    <div>
                      <b>{t('Version', 'Wersja')}</b>
                      <small>{update?.current ?? '…'}</small>
                    </div>
                    {update?.news.length ? (
                      <button className="act primary" disabled={busy || working} onClick={apply}>
                        {t('Update and restart', 'Zaktualizuj i uruchom ponownie')}
                      </button>
                    ) : (
                      <button className="act" disabled={working} onClick={check}>
                        {t('Check for updates', 'Sprawdź aktualizacje')}
                      </button>
                    )}
                  </div>
                  {status && <p className="note">{status}</p>}
                  {busy && <p className="note">{t('Wait until the agents finish.', 'Poczekaj, aż agenci skończą.')}</p>}
                  <h4>{t('Agents', 'Agenci')}</h4>
                  {!clis && <p className="note">{t('Checking…', 'Sprawdzam…')}</p>}
                  {clis?.map((c) => (
                    <div className="row" key={c.tool}>
                      <div>
                        <b>{TITLES[c.tool]}</b>
                        <small>{c.newer ? `${c.current} → ${c.newer}` : c.current}</small>
                      </div>
                      {c.newer && (
                        <button className="act primary" disabled={busy || working} onClick={() => run(`${t('Updating', 'Aktualizuję')} ${TITLES[c.tool]}…`, () => updateCli(c.tool).then(() => setStatus('')))}>
                          {t('Update', 'Zaktualizuj')}
                        </button>
                      )}
                    </div>
                  ))}
                  {clis && (
                    <div className="row">
                      <div />
                      <button className="act" disabled={working} onClick={() => run(t('Checking…', 'Sprawdzam…'), () => checkClis().then(() => setStatus('')))}>
                        {t('Check agents again', 'Sprawdź agentów ponownie')}
                      </button>
                    </div>
                  )}
                  {update && update.news.length > 0 && (
                    <>
                      <h4>{t('What is new', 'Co nowego')}</h4>
                      <ul>
                        {update.news.map((subject, i) => (
                          <li key={i}>{subject}</li>
                        ))}
                      </ul>
                    </>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
