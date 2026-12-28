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
import type { SentryIssue, Server } from './state.ts';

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

  // klucz projektu w kodzie strony: gdy go brakuje, koordynator wpina go sam (raz na projekt), a karta czeka, aż się pojawi
  const [wired, setWired] = useState<boolean>();
  // program na komputer albo gra: klucz do skopiowania
  const [dsn, setDsn] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!status?.loggedIn || !status.project || changing || status.project.includes('*')) return;
    let stop = false;
    const flag = `koordo-sentry-wired:${folder}:${status.project}`;
    const look = () =>
      Promise.all([invoke<{ dsn: string | null; wired: boolean }>('sentry_wired', { folder }), invoke<Server[]>('server_status', { folders: [folder] })]).then(([x, [server]]) => {
        if (stop) return;
        // zlecenie jest dla stron; program na komputer albo gra wpina wysyłanie po swojemu
        const own = !!server && server.kind !== 'site';
        setDsn(own ? x.dsn ?? '' : '');
        setCopied(false);
        if (own) return setWired(undefined);
        setWired(x.wired);
        if (x.dsn && !localStorage.getItem(flag)) {
          localStorage.setItem(flag, '1');
          window.dispatchEvent(new CustomEvent('sentry-created', { detail: { folder, dsn: x.dsn } }));
        }
      }, () => {});
    // sprawdzamy przy otwarciu karty i za każdym razem, gdy zespół skończy pracę; bez odpytywania w tle
    void look();
    return () => void (stop = true);
  }, [status?.loggedIn, status?.project, changing, folder, busy]);

  // skąd Sentry przyjmuje błędy: jawny klucz DSN bez tej listy pozwala każdemu zasypać projekt fałszywymi błędami
  const [domains, setDomains] = useState<{ allowed: string[]; sites: string[] }>();
  const [guarding, setGuarding] = useState('');
  useEffect(() => {
    if (!status?.loggedIn || !status.project || changing || status.project.includes('*')) return;
    void invoke<{ allowed: string[]; sites: string[] }>('sentry_domains', { folder }).then(setDomains, () => setDomains(undefined));
  }, [status?.loggedIn, status?.project, changing, folder, busy]);
  const open = !domains?.allowed.length || domains.allowed.includes('*');
  const guard = () => {
    setGuarding('now');
    invoke<string[]>('sentry_allow', { folder }).then(
      (allowed) => (setDomains((d) => d && { ...d, allowed }), setGuarding('')),
      (e) => setGuarding(String(e)),
    );
  };
  // `make`: po zalogowaniu z prawem zapisu zakładamy projekt; z wiersza domen zamiast tego od razu je ustawiamy
  const login = (create = false, make = create) => {
    setDoing('login');
    setError('');
    invoke('sentry_login', { create })
      .then(read)
      // po zalogowaniu z prawem tworzenia od razu zakładamy projekt, o który chodziło
      .then(() => (make ? makeProject() : create && guard()))
      .catch((e) => setError(String(e)))
      .finally(() => setDoing(''));
  };
  // założenie projektu na koncie wymaga uprawnienia, którego zwykłe logowanie nie prosi
  const [creating, setCreating] = useState(false);
  // te same znaki przepuszcza sentry.rs; na start nazwa folderu
  const clean = (text: string) => text.replace(/[^\w .-]/g, '').slice(0, 50);
  const [name, setName] = useState(() => clean(folder.split(/[\\/]/).filter(Boolean).pop() ?? 'app'));
  const needWrite = error.includes('project:write');
  const makeProject = () => {
    const org = choices?.find((c) => pick.includes(key(c)))?.org ?? choices?.[0]?.org;
    if (!org) return;
    setCreating(true);
    setError('');
    invoke('sentry_create', { folder, org, name: name.trim() })
      .then(() => {
        setChanging(false);
        setFound(undefined);
        window.dispatchEvent(new Event('project-changed'));
        void read();
      })
      .catch((e) => setError(String(e)))
      .finally(() => setCreating(false));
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
                    <button className="action" onClick={() => login()}>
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
                    <Row state={error && !needWrite ? 'failed' : 'wait'} text={t('Pick the Sentry projects of this app', 'Wybierz projekty tej aplikacji w Sentry', 'Elige los proyectos de Sentry de esta app')} />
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
                    <Row state="wait" text={t('Or create a new project here', 'Albo utwórz tu nowy projekt', 'O crea aquí un proyecto nuevo')} />
                    <form className="fields" onSubmit={(e) => (e.preventDefault(), makeProject())}>
                      <input aria-label={t('Project name', 'Nazwa projektu', 'Nombre del proyecto')} placeholder={t('Project name', 'Nazwa projektu', 'Nombre del proyecto')} value={name} onChange={(e) => setName(clean(e.target.value))} />
                      <button className="action" disabled={creating || !name.trim()} title={t(`Creates the Browser JavaScript project “${name}” in your Sentry organization`, `Zakłada w Twojej organizacji Sentry projekt „${name}” (Browser JavaScript)`, `Crea en tu organización de Sentry el proyecto «${name}» (Browser JavaScript)`)}>
                        {creating ? t('Creating…', 'Tworzę…', 'Creando…') : t('Create', 'Utwórz', 'Crear')}
                      </button>
                    </form>
                    {needWrite && (
                      <Row state="failed" text={t('Sign in again with permission to create projects', 'Zaloguj się ponownie z prawem tworzenia projektów', 'Inicia sesión de nuevo con permiso para crear proyectos')}>
                        <button className="action" onClick={() => login(true)}>
                          {t('Sign in', 'Zaloguj', 'Iniciar sesión')}
                        </button>
                      </Row>
                    )}
                  </>
                ) : (
                  <Row state="failed" text={error ? t('Could not read the projects', 'Nie udało się odczytać projektów', 'No se pudieron leer los proyectos') : t('This account has no Sentry projects yet', 'To konto nie ma jeszcze projektów w Sentry', 'Esta cuenta aún no tiene proyectos en Sentry')} />
                ))}

              {status.project && !changing && !status.project.includes('*') && wired !== undefined && (
                <Row state={wired ? 'done' : 'now'} text={wired ? t('The site code has the project key (deploy it to start sending errors)', 'Kod strony ma klucz projektu (wdróż go, żeby zaczął wysyłać błędy)', 'El código del sitio tiene la clave del proyecto (despliégalo para que envíe errores)') : t('The coordinator is adding the project key to the code…', 'Koordynator wpina klucz projektu w kod…', 'El coordinador está añadiendo la clave del proyecto al código…')} />
              )}
              {status.project && !changing && dsn && (
                <Row state="done" text={t('Project key (DSN), not a secret', 'Klucz projektu (DSN), nie jest tajny', 'Clave del proyecto (DSN), no es secreta')}>
                  <button className="action" onClick={() => void navigator.clipboard.writeText(dsn).then(() => setCopied(true), (e) => setError(String(e)))}>
                    {copied ? t('Copied', 'Skopiowane', 'Copiado') : t('Copy', 'Kopiuj', 'Copiar')}
                  </button>
                </Row>
              )}
              {domains && domains.sites.length > 0 && !changing && (
                <>
                  <Row state={guarding && guarding !== 'now' ? 'failed' : open ? 'wait' : 'done'} text={open ? t('Sentry accepts errors from any website, so anyone with the public key could flood it', 'Sentry przyjmuje błędy z każdej strony, więc każdy z jawnym kluczem może go zasypać', 'Sentry acepta errores de cualquier sitio, así que cualquiera con la clave pública podría inundarlo') : `${t('Errors accepted only from', 'Błędy przyjmowane tylko z', 'Errores aceptados solo de')}: ${domains.allowed.join(', ')}`}>
                    {open && (
                      <button className="action" disabled={guarding === 'now'} onClick={guarding.includes('project:write') ? () => login(true, false) : guard}>
                        {guarding.includes('project:write') ? t('Sign in', 'Zaloguj', 'Iniciar sesión') : `${t('Only', 'Tylko', 'Solo')} ${domains.sites.join(', ')}`}
                      </button>
                    )}
                  </Row>
                  {guarding && guarding !== 'now' && <pre>{guarding}</pre>}
                </>
              )}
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
                <button className="action" onClick={() => login()}>
                  {t('Sign in', 'Zaloguj', 'Iniciar sesión')}
                </button>
              </Row>
              {status.error && <pre>{status.error}</pre>}
            </>
          )}

          {error && !needWrite && <pre>{error}</pre>}
        </IntegrationCard>
        {menu && <Menu menu={{ ...menu, items }} close={() => setMenu(undefined)} />}
      </div>
    </article>
  );
}
