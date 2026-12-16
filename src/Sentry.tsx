// Karta Sentry w czacie: logowanie tokenem i sprawdzanie błędów projektu; wynik ląduje na czacie.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { IntegrationCard } from './IntegrationCard.tsx';
import { CliAccount } from './Account.tsx';
import { Avatar } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';
import { Menu, type MenuState } from './Menu.tsx';
import type { SentryIssue } from './state.ts';

type Choice = { org: string; project: string; name: string; all: boolean };
type Status = { loggedIn: boolean; project: string | null; error: string | null; readOnly: boolean; loginMethods?: string[] };
const key = (c: Choice) => `${c.org}/${c.project}`;

export function Sentry({ folder, busy, close }: { folder: string; busy: boolean; close: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [doing, setDoing] = useState<'' | 'login' | 'look'>('');
  const [error, setError] = useState('');
  const [found, setFound] = useState<SentryIssue[]>();
  // „Napraw”: zlecone, a potem zespół pracuje; po pracy sami czytamy błędy jeszcze raz
  const [fixing, setFixing] = useState<'' | 'sent' | 'working'>('');
  const spinning = doing === 'look' || fixing !== '';
  // po udanym „Napraw” przycisk to pokazuje, dopóki nie sprawdzisz od nowa
  const [repaired, setRepaired] = useState(false);
  const fixed = repaired && found?.length === 0;
  const [choices, setChoices] = useState<Choice[]>();
  const [pick, setPick] = useState<string[]>([]);
  const [changing, setChanging] = useState(false);
  const [menu, setMenu] = useState<MenuState>();

  const read = () => invoke<Status>('sentry_status', { folder }).then(setStatus);
  useEffect(() => void read(), [folder]);
  // zalogowany, ale nie wiadomo który to projekt: pokazujemy listę do wyboru
  useEffect(() => {
    if (!status?.loggedIn || (status.project && !changing)) return;
    setChoices(undefined);
    invoke<Choice[]>('sentry_projects', { folder }).then((list) => {
      setChoices(list);
      // przy zmianie zaczynamy od tego, co już wybrane, a za pierwszym razem od pierwszej pozycji
      const now = status.project?.split(', ') ?? [];
      const same = list.filter((c) => now.includes(c.project));
      setPick((same.length ? same : list.slice(0, 1)).map(key));
    }, (e) => (setChoices([]), setError(String(e))));
  }, [status?.loggedIn, status?.project, changing, folder]);

  const login = () => {
    setDoing('login');
    setError('');
    invoke('sentry_login')
      .then(read)
      .catch((e) => setError(String(e)))
      .finally(() => setDoing(''));
  };
  const label = (c: Choice) => `${c.name} (${c.org})`;
  // „wszystkie projekty” organizacji i pojedyncze jej projekty wykluczają się nawzajem
  const toggle = (c: Choice) =>
    setPick((now) =>
      now.includes(key(c))
        ? now.filter((k) => k !== key(c))
        : [...now.filter((k) => !(k.startsWith(`${c.org}/`) && (c.all || k === `${c.org}/*`))), key(c)],
    );
  const items = () => (choices ?? []).map((c) => ({ label: label(c), checked: pick.includes(key(c)), keep: true, onClick: () => toggle(c) }));
  const choose = () => {
    setMenu(undefined);
    invoke('sentry_choose', { folder, projects: pick }).then(() => {
      setChanging(false);
      setFound(undefined);
      window.dispatchEvent(new Event('project-changed'));
      void read();
    }, (e) => setError(String(e)));
  };
  // błędy trafiają na czat jako wiadomość koordo, żeby można je było od razu omówić z agentem
  const look = () => {
    setDoing('look');
    setError('');
    invoke<SentryIssue[]>('sentry_issues', { folder })
      .then((issues) => {
        setFound(issues);
        setRepaired(false);
        window.dispatchEvent(new CustomEvent('sentry', { detail: { folder, issues } }));
      })
      .catch((e) => setError(String(e)))
      .finally(() => setDoing(''));
  };

  const fix = () => (setFixing('sent'), window.dispatchEvent(new CustomEvent('sentry-fix', { detail: { folder, issues: found } })));
  useEffect(() => {
    if (fixing === 'sent' && busy) setFixing('working');
    if (fixing === 'working' && !busy) {
      // bez wiadomości na czacie: wystarczy, że wiersz w karcie pokaże nową liczbę
      void invoke<SentryIssue[]>('sentry_issues', { folder })
        .then((issues) => (setFound(issues), setRepaired(true)), (e) => setError(String(e)))
        .finally(() => setFixing(''));
    }
    // gdyby zlecenie nie ruszyło (np. zespół bez agentów), kółko nie kręci się w nieskończoność
    if (fixing !== 'sent' || busy) return;
    const giveUp = setTimeout(() => setFixing(''), 30_000);
    return () => clearTimeout(giveUp);
  }, [fixing, busy, folder]);

  return (
    <article className="message" data-card="sentry">
      <Avatar name="koordo" color="" />
      <div className="body">
        <header>
          <strong>koordo</strong>
        </header>
        <IntegrationCard>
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
            // bez pytania „Użyj tego”: tu tylko czytamy, więc zalogowane konto wystarcza
            <CliAccount service="sentry" folder={folder} chosen use={() => {}} changed={() => void read()}>
              {!!status.loginMethods?.length && (
                <Row state="done" text={t('Available sign-in methods', 'Dostępne metody logowania', 'Métodos de acceso disponibles') + ': ' +
                  status.loginMethods.map(method => method === 'password' ? t('Password', 'Hasło', 'Contraseña') : method).join(', ')} />
              )}
              {status.readOnly &&
                (doing === 'login' ? (
                  <Row state="now" text={t('Finish signing in in your browser…', 'Dokończ logowanie w przeglądarce…', 'Termina de iniciar sesión en el navegador…')} />
                ) : (
                  <Row state="failed" text={t('This sign-in can only read, so errors cannot be closed', 'To logowanie tylko czyta, więc błędów nie da się zamknąć', 'Esta sesión solo lee, así que no se pueden cerrar errores')}>
                    <button className="action" onClick={login}>
                      {t('Sign in again', 'Zaloguj ponownie', 'Volver a entrar')}
                    </button>
                  </Row>
                ))}
              {(status.project && !changing ? (
                  <Row state="done" text={status.project.replace('*', t('All projects of the organization', 'Wszystkie projekty organizacji', 'Todos los proyectos de la organización'))}>
                    <button className="action" onClick={() => setChanging(true)}>
                      {t('Change', 'Zmień', 'Cambiar')}
                    </button>
                  </Row>
                ) : !choices ? (
                  <Row state="now" text={t('Reading your Sentry projects…', 'Czytam Twoje projekty w Sentry…', 'Leyendo tus proyectos de Sentry…')} />
                ) : choices.length > 0 ? (
                  <>
                    <Row state={error ? 'failed' : 'wait'} text={t('Pick the Sentry projects of this app', 'Wybierz projekty tej aplikacji w Sentry', 'Elige los proyectos de Sentry de esta app')} />
                    <div className="fields">
                      <button
                        className="pick"
                        aria-haspopup="menu"
                        onClick={(e) => {
                          const box = e.currentTarget.getBoundingClientRect();
                          setMenu({ x: box.left, y: box.bottom + 4, anchor: box, items });
                        }}
                      >
                        <span>{choices.filter((c) => pick.includes(key(c))).map(label).join(', ')}</span>
                        <span className="arrow">⌄</span>
                      </button>
                      <button className="action" disabled={!pick.length} onClick={choose}>
                        {t('Choose', 'Wybierz', 'Elegir')}
                      </button>
                    </div>
                  </>
                ) : (
                  <Row state="failed" text={error ? t('Could not read the projects', 'Nie udało się odczytać projektów', 'No se pudieron leer los proyectos') : t('This account has no Sentry projects yet', 'To konto nie ma jeszcze projektów w Sentry', 'Esta cuenta aún no tiene proyectos en Sentry')} />
                ))}

              {status.project && !changing && (
                <Row state={error || found?.length ? 'failed' : found === undefined ? 'wait' : 'done'} text={found === undefined ? t('Unresolved errors', 'Nierozwiązane błędy', 'Errores sin resolver') : `${t('Unresolved errors', 'Nierozwiązane błędy', 'Errores sin resolver')}: ${found.length}`}>
                  {/* w trakcie zamiast napisu kręci się kółko; napis zostaje niewidoczny, żeby przycisk nie zmieniał szerokości */}
                  <button className={spinning ? 'action spinning' : fixed ? 'action fixed' : 'action'} disabled={spinning} aria-busy={spinning} onClick={found?.length ? fix : look}>
                    {fixed ? t('Fixed', 'Naprawione', 'Arreglado') : found?.length ? t('Fix', 'Napraw', 'Arreglar') : found === undefined ? t('Check', 'Sprawdź', 'Comprobar') : t('Check again', 'Sprawdź ponownie', 'Comprobar de nuevo')}
                  </button>
                </Row>
              )}
            </CliAccount>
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

          {error && <pre>{error}</pre>}
        </IntegrationCard>
        {menu && <Menu menu={{ ...menu, items }} close={() => setMenu(undefined)} />}
      </div>
    </article>
  );
}
