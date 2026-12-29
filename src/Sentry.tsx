// Karta Sentry w czacie: logowanie tokenem i sprawdzanie błędów projektu; wynik ląduje na czacie.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { CardHeader, IntegrationCard } from './IntegrationCard.tsx';
import { CliAccount } from './Account.tsx';
import { Avatar } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';
import { Menu, type MenuState } from './Menu.tsx';
import { fixingIn, lookAsked, sentrySeen } from './sentryWatch.ts';
import type { SentryIssue, Server } from './state.ts';
import { icons, SupabaseStep } from './SupabaseStep.tsx';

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
    if (!org || creating || !name.trim()) return;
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
  // znalezione błędy trafiają na czat jako wiadomość koordo, żeby można je było od razu omówić z agentem
  const look = () => {
    setDoing('look');
    setError('');
    invoke<SentryIssue[]>('sentry_issues', { folder })
      .then((issues) => {
        setFound(issues);
        setRepaired(false);
        sentrySeen(folder, issues);
        // brak błędów widać już na karcie
        if (issues.length) window.dispatchEvent(new CustomEvent('sentry', { detail: { folder, issues } }));
      })
      .catch((e) => setError(String(e)))
      .finally(() => setDoing(''));
  };
  // nowy błąd sam otworzył kartę: sprawdzamy od razu, jakby ktoś kliknął „Sprawdź”
  useEffect(() => {
    if (status && lookAsked.delete(folder) && status.loggedIn) look();
  }, [status, folder]);
  useEffect(() => {
    if (!fixing) return;
    fixingIn.add(folder);
    return () => void fixingIn.delete(folder);
  }, [fixing, folder]);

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
        <CardHeader />
        <IntegrationCard className="supabase-card">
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
                <SupabaseStep title={t('Available sign-in methods', 'Dostępne metody logowania', 'Métodos de acceso disponibles')} detail={status.loginMethods.map(method => method === 'password' ? t('Password', 'Hasło', 'Contraseña') : method).join(', ')} />
              )}
              {status.readOnly &&
                (doing === 'login' ? (
                  <Row state="now" text={t('Finish signing in in your browser…', 'Dokończ logowanie w przeglądarce…', 'Termina de iniciar sesión en el navegador…')} />
                ) : (
                  <SupabaseStep pending icon={icons.key} title={t('Permissions', 'Uprawnienia', 'Permisos')} detail={t('Read only, so errors cannot be closed', 'Tylko odczyt, więc błędów nie da się zamknąć', 'Solo lectura, así que no se pueden cerrar errores')}>
                    <button className="action" onClick={() => login()}>
                      {t('Sign in again', 'Zaloguj ponownie', 'Volver a entrar')}
                    </button>
                  </SupabaseStep>
                ))}
              {(status.project && !changing ? (
                  <SupabaseStep title={t('Project', 'Projekt', 'Proyecto')} detail={status.project.replace('*', t('All projects of the organization', 'Wszystkie projekty organizacji', 'Todos los proyectos de la organización'))}>
                    <button className="action" onClick={() => setChanging(true)}>
                      {t('Change', 'Zmień', 'Cambiar')}
                    </button>
                  </SupabaseStep>
                ) : !choices ? (
                  <Row state="now" text={t('Reading your Sentry projects…', 'Czytam Twoje projekty w Sentry…', 'Leyendo tus proyectos de Sentry…')} />
                ) : choices.length > 0 ? (
                  <>
                    <SupabaseStep
                      pending
                      icon={icons.folder}
                      title={t('Projects of this app', 'Projekty tej aplikacji', 'Proyectos de esta app')}
                      detail={
                        <span className="fields">
                          <button
                            className="pick"
                            aria-label={t('Pick the Sentry projects of this app', 'Wybierz projekty tej aplikacji w Sentry', 'Elige los proyectos de Sentry de esta app')}
                            aria-haspopup="menu"
                            onClick={(e) => {
                              const box = e.currentTarget.getBoundingClientRect();
                              setMenu({ x: box.left, y: box.bottom + 4, anchor: box, items });
                            }}
                          >
                            <span>{choices.filter((c) => pick.includes(key(c))).map(label).join(', ')}</span>
                            <span className="arrow">⌄</span>
                          </button>
                        </span>
                      }
                    >
                      <button className="action" disabled={!pick.length} onClick={choose}>
                        {t('Choose', 'Wybierz', 'Elegir')}
                      </button>
                    </SupabaseStep>
                    <SupabaseStep
                      pending
                      icon={icons.plus}
                      title={t('Or a new project', 'Albo nowy projekt', 'O un proyecto nuevo')}
                      detail={
                        <span className="fields">
                          <input aria-label={t('Project name', 'Nazwa projektu', 'Nombre del proyecto')} placeholder={t('Project name', 'Nazwa projektu', 'Nombre del proyecto')} value={name} onChange={(e) => setName(clean(e.target.value))} onKeyDown={(e) => e.key === 'Enter' && makeProject()} />
                        </span>
                      }
                    >
                      <button className="action quiet" disabled={creating || !name.trim()} onClick={makeProject} title={t(`Creates the Browser JavaScript project “${name}” in your Sentry organization`, `Zakłada w Twojej organizacji Sentry projekt „${name}” (Browser JavaScript)`, `Crea en tu organización de Sentry el proyecto «${name}» (Browser JavaScript)`)}>
                        {creating ? t('Creating…', 'Tworzę…', 'Creando…') : t('Create', 'Utwórz', 'Crear')}
                      </button>
                    </SupabaseStep>
                    {needWrite && (
                      <SupabaseStep pending icon={icons.key} title={t('Permissions', 'Uprawnienia', 'Permisos')} detail={t('Sign in again with permission to create projects', 'Zaloguj się ponownie z prawem tworzenia projektów', 'Inicia sesión de nuevo con permiso para crear proyectos')}>
                        <button className="action" onClick={() => login(true)}>
                          {t('Sign in', 'Zaloguj', 'Iniciar sesión')}
                        </button>
                      </SupabaseStep>
                    )}
                  </>
                ) : (
                  <SupabaseStep pending icon={icons.folder} title={t('Project', 'Projekt', 'Proyecto')} detail={error ? t('Could not read the projects', 'Nie udało się odczytać projektów', 'No se pudieron leer los proyectos') : t('This account has no Sentry projects yet', 'To konto nie ma jeszcze projektów w Sentry', 'Esta cuenta aún no tiene proyectos en Sentry')} />
                ))}

              {status.project && !changing && !status.project.includes('*') && wired !== undefined && (
                <SupabaseStep pending={!wired} icon={icons.key} title={t('Key in the site code', 'Klucz w kodzie strony', 'Clave en el código del sitio')} detail={wired ? t('Added, works once the site is deployed.', 'Dodany, działa po wdrożeniu strony.', 'Añadida, funciona cuando el sitio está desplegado.') : t('The coordinator is adding it…', 'Koordynator właśnie go dodaje…', 'El coordinador la está añadiendo…')} />
              )}
              {status.project && !changing && dsn && (
                <SupabaseStep title={t('Project key (DSN)', 'Klucz projektu (DSN)', 'Clave del proyecto (DSN)')} detail={t('It is not a secret', 'Nie jest tajny', 'No es secreta')}>
                  <button className="action" onClick={() => void navigator.clipboard.writeText(dsn).then(() => setCopied(true), (e) => setError(String(e)))}>
                    {copied ? t('Copied', 'Skopiowane', 'Copiado') : t('Copy', 'Kopiuj', 'Copiar')}
                  </button>
                </SupabaseStep>
              )}
              {domains && domains.sites.length > 0 && !changing && (
                <>
                  <SupabaseStep
                    pending={open || (!!guarding && guarding !== 'now')}
                    icon={icons.shield}
                    title={t('Accepted sites', 'Dozwolone strony', 'Sitios permitidos')}
                    detail={open ? `${t('Any site can send errors here. Limit to', 'Każda strona może tu wysyłać błędy. Ogranicz do', 'Cualquier sitio puede enviar errores aquí. Limitar a')}: ${domains.sites.join(', ')}` : domains.allowed.join(', ')}
                  >
                    {open && (
                      <button className="action" disabled={guarding === 'now'} onClick={guarding.includes('project:write') ? () => login(true, false) : guard}>
                        {guarding.includes('project:write') ? t('Sign in', 'Zaloguj', 'Iniciar sesión') : t('Limit', 'Ogranicz', 'Limitar')}
                      </button>
                    )}
                  </SupabaseStep>
                  {guarding && guarding !== 'now' && <pre>{guarding}</pre>}
                </>
              )}
              {status.project && !changing && (
                <SupabaseStep
                  pending={spinning || !!error || found === undefined || found.length > 0}
                  icon={icons.alert}
                  title={t('Unresolved errors', 'Nierozwiązane błędy', 'Errores sin resolver')}
                  detail={
                    <span role="status">
                      {doing === 'look' ? t('Checking…', 'Sprawdzam…', 'Comprobando…') : fixing ? t('The team is fixing them…', 'Zespół je naprawia…', 'El equipo los está arreglando…') : error ? t('Something went wrong', 'Coś poszło nie tak', 'Algo ha fallado') : found === undefined ? t('Not checked yet', 'Jeszcze nie sprawdzono', 'Aún sin comprobar') : found.length ? `${t('Found', 'Znaleziono', 'Encontrados')}: ${found.length}` : fixed ? t('All fixed', 'Wszystkie naprawione', 'Todos arreglados') : t('None in the last 14 days', 'Brak z ostatnich 14 dni', 'Ninguno en los últimos 14 días')}
                    </span>
                  }
                >
                  {/* w trakcie zamiast napisu kręci się kółko; napis zostaje niewidoczny, żeby przycisk nie zmieniał szerokości */}
                  <button className={spinning ? 'action spinning' : 'action'} disabled={spinning} aria-busy={spinning} onClick={found?.length ? fix : look}>
                    {found?.length ? t('Fix', 'Napraw', 'Arreglar') : t('Check', 'Sprawdź', 'Comprobar')}
                  </button>
                </SupabaseStep>
              )}
            </CliAccount>
          ) : doing === 'login' ? (
            <Row state="now" text={t('Finish signing in in your browser…', 'Dokończ logowanie w przeglądarce…', 'Termina de iniciar sesión en el navegador…')} />
          ) : (
            <>
              <SupabaseStep pending icon={icons.person} title={t('Account', 'Konto', 'Cuenta')} detail={error || status.error ? t('Could not sign in', 'Nie udało się zalogować', 'No se pudo iniciar sesión') : t('Not signed in', 'Nie zalogowano', 'Sin iniciar sesión')}>
                <button className="action" onClick={() => login()}>
                  {t('Sign in', 'Zaloguj', 'Iniciar sesión')}
                </button>
              </SupabaseStep>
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
