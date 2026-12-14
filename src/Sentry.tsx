// Karta Sentry w czacie: logowanie tokenem i sprawdzanie błędów projektu; wynik ląduje na czacie.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Avatar } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';
import { Menu, type MenuState } from './Menu.tsx';
import type { SentryIssue } from './state.ts';

type Choice = { org: string; project: string; name: string; all: boolean };
type Status = { loggedIn: boolean; project: string | null; error: string | null };

export function Sentry({ folder, close }: { folder: string; close: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [doing, setDoing] = useState<'' | 'login' | 'look'>('');
  const [error, setError] = useState('');
  const [found, setFound] = useState<number>();
  const [choices, setChoices] = useState<Choice[]>();
  const [pick, setPick] = useState('');
  const [changing, setChanging] = useState(false);
  const [menu, setMenu] = useState<MenuState>();
  const card = useRef<HTMLElement>(null);

  const read = () => invoke<Status>('sentry_status', { folder }).then(setStatus);
  useEffect(() => void read(), [folder]);
  // zalogowany, ale nie wiadomo który to projekt: pokazujemy listę do wyboru
  useEffect(() => {
    if (!status?.loggedIn || (status.project && !changing)) return;
    setChoices(undefined);
    invoke<Choice[]>('sentry_projects', { folder }).then((list) => (setChoices(list), setPick(`${list[0]?.org}/${list[0]?.project}`)), (e) => (setChoices([]), setError(String(e))));
  }, [status?.loggedIn, status?.project, changing, folder]);
  useLayoutEffect(() => {
    card.current?.scrollIntoView({ block: 'nearest' });
  }, [status, doing, error, found]);

  const login = () => {
    setDoing('login');
    setError('');
    invoke('sentry_login')
      .then(read)
      .catch((e) => setError(String(e)))
      .finally(() => setDoing(''));
  };
  const label = (c?: Choice) => (c ? `${c.name} (${c.org})` : '');
  const choose = () => {
    const [org, project] = pick.split('/');
    invoke('sentry_choose', { folder, org, project }).then(() => (setChanging(false), setFound(undefined), read()), (e) => setError(String(e)));
  };
  // błędy trafiają na czat jako wiadomość koordo, żeby można je było od razu omówić z agentem
  const look = () => {
    setDoing('look');
    setError('');
    invoke<SentryIssue[]>('sentry_issues', { folder })
      .then((issues) => {
        setFound(issues.length);
        window.dispatchEvent(new CustomEvent('sentry', { detail: { folder, issues } }));
      })
      .catch((e) => setError(String(e)))
      .finally(() => setDoing(''));
  };

  return (
    <article className="message" ref={card}>
      <Avatar name="koordo" color="" />
      <div className="body">
        <header>
          <strong>koordo</strong>
        </header>
        <div className="card cloud">
          <div className="title">
            <Mark service="sentry" />
            Sentry
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>

          {!status ? (
            <Row state="now" text={t('Checking sign-in…', 'Sprawdzam logowanie…', 'Comprobando la sesión…')} />
          ) : status.loggedIn ? (
            <Row state="done" text={t('Signed in', 'Zalogowano', 'Sesión iniciada')} />
          ) : doing === 'login' ? (
            <Row state="now" text={t('Finish signing in in your browser…', 'Dokończ logowanie w przeglądarce…', 'Termina de iniciar sesión en el navegador…')} />
          ) : (
            <>
              <Row state={error || status.error ? 'failed' : 'wait'} text={t('Sign in to your account', 'Zaloguj się na swoje konto', 'Inicia sesión en tu cuenta')}>
                <button className="action" onClick={login}>
                  {t('Sign in', 'Zaloguj', 'Iniciar sesión')}
                </button>
              </Row>
              {status.error && <pre>{status.error}</pre>}
            </>
          )}

          {status?.loggedIn &&
            (status.project && !changing ? (
              <Row state="done" text={status.project === '*' ? t('All projects of the organization', 'Wszystkie projekty organizacji', 'Todos los proyectos de la organización') : status.project}>
                <button className="action" onClick={() => setChanging(true)}>
                  {t('Change', 'Zmień', 'Cambiar')}
                </button>
              </Row>
            ) : !choices ? (
              <Row state="now" text={t('Reading your Sentry projects…', 'Czytam Twoje projekty w Sentry…', 'Leyendo tus proyectos de Sentry…')} />
            ) : choices.length > 0 ? (
              <>
                <Row state="wait" text={t('Pick the Sentry project of this app', 'Wybierz projekt tej aplikacji w Sentry', 'Elige el proyecto de Sentry de esta app')} />
                <div className="fields">
                  <button
                    className="pick"
                    aria-haspopup="menu"
                    onClick={(e) => {
                      const box = e.currentTarget.getBoundingClientRect();
                      setMenu({
                        x: box.left,
                        y: box.bottom + 4,
                        items: () => choices.map((c) => ({ label: `${c.name} (${c.org})`, checked: `${c.org}/${c.project}` === pick, onClick: () => setPick(`${c.org}/${c.project}`) })),
                      });
                    }}
                  >
                    <span>{label((choices ?? []).find((c) => `${c.org}/${c.project}` === pick))}</span>
                    <span className="arrow">⌄</span>
                  </button>
                  <button className="action" onClick={choose}>
                    {t('Choose', 'Wybierz', 'Elegir')}
                  </button>
                </div>
              </>
            ) : (
              <Row state="failed" text={t('This account has no Sentry projects yet', 'To konto nie ma jeszcze projektów w Sentry', 'Esta cuenta aún no tiene proyectos en Sentry')} />
            ))}

          {status?.loggedIn && status.project && !changing && (
            doing === 'look' ? (
              <Row state="now" text={t('Reading errors from Sentry…', 'Czytam błędy z Sentry…', 'Leyendo errores de Sentry…')} />
            ) : (
              <Row state={found === undefined ? 'wait' : 'done'} text={found === undefined ? t('Unresolved errors', 'Nierozwiązane błędy', 'Errores sin resolver') : `${t('Unresolved errors', 'Nierozwiązane błędy', 'Errores sin resolver')}: ${found}`}>
                <button className="action" onClick={look}>
                  {found === undefined ? t('Check', 'Sprawdź', 'Comprobar') : t('Check again', 'Sprawdź ponownie', 'Comprobar de nuevo')}
                </button>
              </Row>
            )
          )}

          {error && <pre>{error}</pre>}
        </div>
        {menu && <Menu menu={menu} close={() => setMenu(undefined)} />}
      </div>
    </article>
  );
}
