// Karta AWS Amplify: programy, logowanie przez przeglądarkę, wybór regionu, aplikacji i gałęzi, wdrożenie i dostęp agentów.
import { invoke } from './invoke.ts';
import { useEffect, useRef, useState } from 'react';
import { AccountRow, SignInWait } from './Account.tsx';
import { Avatar, Web } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { lang, t } from './i18n.ts';
import { CardHeader, IntegrationCard } from './IntegrationCard.tsx';
import { Mark, TileMark } from './Mark.tsx';
import { Menu, type MenuState, under } from './Menu.tsx';
import { icons, SupabaseStep } from './SupabaseStep.tsx';

type Link = { region: string; app: string; name: string; branch: string; url: string; repo: boolean };
type Status = { installed: boolean; uv: boolean; loggedIn: boolean; connected: boolean; account?: string | null; link?: Link | null };
type App = { id: string; name: string };
type Job = { id: string; state: 'ok' | 'failed' | 'cancelled' | 'running' };
type Doing = 'check' | 'install' | 'login' | 'apps' | 'branches' | 'save' | 'deploy' | 'create';

const programs = [
  { program: 'aws', field: 'installed', name: 'AWS CLI 2.32+', url: 'https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html' },
  { program: 'uv', field: 'uv', name: 'uv', url: 'https://docs.astral.sh/uv/getting-started/installation/' },
] as const;
type Program = typeof programs[number];

// regiony, w których działa Amplify Hosting
const REGIONS: Record<string, [city: string, country: string]> = {
  'eu-central-1': ['Frankfurt', 'de'], 'eu-west-1': ['Ireland', 'ie'], 'eu-west-2': ['London', 'gb'], 'eu-west-3': ['Paris', 'fr'], 'eu-north-1': ['Stockholm', 'se'], 'eu-south-1': ['Milan', 'it'],
  'us-east-1': ['N. Virginia', 'us'], 'us-east-2': ['Ohio', 'us'], 'us-west-1': ['N. California', 'us'], 'us-west-2': ['Oregon', 'us'], 'ca-central-1': ['Canada', 'ca'], 'sa-east-1': ['São Paulo', 'br'],
  'ap-south-1': ['Mumbai', 'in'], 'ap-southeast-1': ['Singapore', 'sg'], 'ap-southeast-2': ['Sydney', 'au'], 'ap-northeast-1': ['Tokyo', 'jp'], 'ap-northeast-2': ['Seoul', 'kr'], 'ap-northeast-3': ['Osaka', 'jp'], 'ap-east-1': ['Hong Kong', 'hk'], 'me-south-1': ['Bahrain', 'bh'],
};
// pozycja „nowa aplikacja” na liście; identyfikatory AWS zaczynają się od „d”
const NEW = '+';
const place = (region: string) => REGIONS[region] ? `${REGIONS[region][0]} (${region})` : region;
// obrazki z flag-icons (MIT), bo Windows nie rysuje emoji flag
const FLAGS = import.meta.glob('./logos/flags/*.svg', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const flag = (region: string) => REGIONS[region] && <img className="flag" src={FLAGS[`./logos/flags/${REGIONS[region][1]}.svg`]} alt="" />;
const country = (region: string) => new Intl.DisplayNames(lang, { type: 'region' }).of(REGIONS[region][1].toUpperCase());
const consoleUrl = (region: string, link?: Link | null) => `https://${region}.console.aws.amazon.com/amplify/apps${link ? `/${link.app}/overview` : ''}`;

export function Amplify({ folder, enabled, openRepo, close }: { folder: string; enabled: boolean; openRepo: (site: 'github' | 'gitlab') => void; close: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [editing, setEditing] = useState(false);
  const changeButton = useRef<HTMLButtonElement>(null);
  const [region, setRegion] = useState('');
  const [apps, setApps] = useState<App[]>();
  const [app, setApp] = useState('');
  const [branches, setBranches] = useState<string[]>();
  const [branch, setBranch] = useState('');
  // `undefined`: jeszcze nie wiadomo, `null`: gałęzi nikt jeszcze nie budował
  const [job, setJob] = useState<Job | null>();
  const [doing, setDoing] = useState<Doing | undefined>('check');
  const [installing, setInstalling] = useState<Program>();
  const [plans, setPlans] = useState<Partial<Record<Program['program'], string | null>>>({});
  const [error, setError] = useState('');
  const [failed, setFailed] = useState<Doing>();
  // skąd Amplify weźmie kod; `null`: projekt nie jest jeszcze nigdzie wysłany
  const [repo, setRepo] = useState<{ site: string; name: string } | null>();
  // repozytorium jest, ale bez plików strony
  const [unsent, setUnsent] = useState(false);
  // aplikacja zakładana właśnie w konsoli AWS
  const creating = useRef(false);
  const [menu, setMenu] = useState<MenuState>();
  // odpowiedź dla poprzedniego folderu, konta albo regionu już się nie liczy
  const turn = useRef(0);
  const link = status?.link;
  const access = (on: boolean) => window.dispatchEvent(new CustomEvent('amplify-access', { detail: { folder, enabled: on } }));

  /** Jedna czynność naraz; `current` mówi, czy jej wynik jest jeszcze potrzebny. */
  const run = async (what: Doing, action: (current: () => boolean) => Promise<void>) => {
    const mine = ++turn.current;
    const current = () => mine === turn.current;
    setDoing(what);
    setError('');
    try {
      await action(current);
    } catch (e) {
      if (current()) {
        setError(String(e));
        setFailed(what);
      }
    } finally {
      if (current()) setDoing(undefined);
    }
  };

  const read = async (current: () => boolean) => {
    const next = await invoke<Status>('amplify_status', { folder });
    if (!current()) return next;
    setEditing(false);
    setStatus(next);
    setRegion(next.link?.region ?? '');
    setApps(next.link ? [{ id: next.link.app, name: next.link.name }] : undefined);
    setApp(next.link?.app ?? '');
    setBranches(next.link ? [next.link.branch] : undefined);
    setBranch(next.link?.branch ?? '');
    for (const { program, field } of programs) {
      if (!next[field]) void invoke<string | null>('install_plan', { program }).then((plan) => setPlans((all) => ({ ...all, [program]: plan })), () => {});
    }
    return next;
  };
  const readRepo = async () => {
    for (const [command, site] of [['github', 'GitHub'], ['gitlab', 'GitLab']]) {
      const name = await invoke<string | null>(command, { folder });
      if (name) return { site, name };
    }
    return null;
  };
  useEffect(() => {
    let active = true;
    const again = () => void readRepo().then((found) => { if (active) setRepo(found); }, () => {});
    const pushed = (e: Event) => { if ((e as CustomEvent<{ folder: string }>).detail.folder === folder) { setUnsent(false); again(); } };
    setRepo(undefined);
    setUnsent(false);
    creating.current = false;
    again();
    window.addEventListener('pushed', pushed);
    return () => { active = false; window.removeEventListener('pushed', pushed); };
  }, [folder]);
  const load = () => run('check', async (current) => void await read(current));
  useEffect(() => {
    setStatus(undefined);
    setJob(undefined);
    void load();
    return () => void turn.current++;
  }, [folder]);
  // program zainstalowany z instrukcji, poza Koordo: sprawdzamy po powrocie do okna
  useEffect(() => {
    const again = () => {
      if (doing || !status) return;
      if (!(status.installed && status.uv)) void load();
      // powrót z konsoli AWS: nowa aplikacja pojawia się sama
      else if (creating.current && region && !apps?.length) change();
    };
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  });

  const login = () => run('login', async (current) => {
    let failed = '';
    await invoke('amplify_login', { folder }).catch((e) => { failed = String(e); });
    const next = await read(current);
    // inne konto: agenci tracą dostęp, dopóki nie włączysz go ponownie
    if (!failed && !next.connected && enabled) access(false);
    if (!next.connected) setJob(undefined);
    window.dispatchEvent(new Event('project-changed'));
    if (failed) throw failed;
  });

  const install = (item: Program) => run('install', async (current) => {
    setInstalling(item);
    // instalator zgłasza błąd także wtedy, gdy program już jest, więc liczy się to, czy Koordo go widzi
    const problem = await invoke('install_program', { program: item.program }).then(() => '', String).finally(() => setInstalling(undefined));
    const next = await read(current);
    if (!next[item.field]) throw problem || t(
      `Installation finished, but Koordo still cannot find ${item.name}. Restart Koordo and check again.`,
      `Instalacja zakończona, ale Koordo nadal nie wykrywa ${item.name}. Uruchom Koordo ponownie i sprawdź jeszcze raz.`,
      `La instalación terminó, pero Koordo aún no detecta ${item.name}. Reinicia Koordo y vuelve a comprobarlo.`);
  });

  const chooseApp = (id: string, where = region) => {
    setApp(id);
    setBranch('');
    setBranches(undefined);
    if (id === NEW) return setError('');
    return run('branches', async (current) => {
      const found = await invoke<string[]>('amplify_branches', { folder, region: where, app: id });
      if (!current()) return;
      setBranches(found);
      setBranch(link && link.region === where && link.app === id && found.includes(link.branch) ? link.branch : found[0] ?? '');
    });
  };
  const chooseRegion = (id: string) => {
    if (!link) localStorage.setItem('amplify-region', id);
    setRegion(id);
    setApps(undefined);
    setApp('');
    setBranches(undefined);
    setBranch('');
    let selected: string | undefined;
    void run('apps', async (current) => {
      const found = await invoke<App[]>('amplify_apps', { folder, region: id });
      if (!current()) return;
      setApps(found);
      if (found.length) creating.current = false;
      if (link?.region === id && found.some(item => item.id === link.app)) selected = link.app;
      else if (found.length === 1) selected = found[0].id;
    }).then(() => { if (selected) void chooseApp(selected, id); });
  };
  // po otwarciu znamy tylko połączoną aplikację, więc pełną listę bierzemy przy zmianie
  const change = () => chooseRegion(region);
  // ostatnio wybrany region, także w nowym projekcie; połączona aplikacja ma swój
  useEffect(() => {
    const last = localStorage.getItem('amplify-region');
    if (last && REGIONS[last] && status?.loggedIn && !status.link && !region && !doing) chooseRegion(last);
  }, [status, region, doing]);

  const save = (off = false) => run('save', async (current) => {
    const made = await invoke<Link | null>('amplify_select', { folder, region, app: off ? null : app, branch });
    access(false);
    window.dispatchEvent(new Event('project-changed'));
    if (!current()) return;
    setJob(undefined);
    setEditing(false);
    setStatus((old) => old && { ...old, link: made, connected: !!made });
    if (made) localStorage.setItem('amplify-region', made.region);
    if (off) {
      setRegion('');
      setApps(undefined);
      setApp('');
      setBranches(undefined);
      setBranch('');
    }
  });

  const create = () => run('create', async (current) => {
    const made = await invoke<Link | null>('amplify_create', { folder, region });
    if (!made) return setUnsent(true);
    access(false);
    window.dispatchEvent(new Event('project-changed'));
    if (current()) await read(current);
  });

  const deploy = () => run('deploy', async (current) => {
    const started = await invoke<Job | null>('amplify_deploy', { folder });
    if (current()) setJob(started);
  });
  // stan ostatniego budowania; dopóki trwa, pytamy co kilka sekund
  const key = link ? `${folder} ${link.region} ${link.app} ${link.branch}` : '';
  const state = job?.state;
  useEffect(() => {
    if (!key) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = () => invoke<Job | null>('amplify_job', { folder }).then(
      (next) => {
        if (!active) return;
        setJob(next);
        if (next?.state === 'running') timer = setTimeout(ask, 6000);
      },
      // bez odpowiedzi w trakcie budowania pytamy dalej; przy otwarciu zostaje sam przycisk
      () => { if (active) state === 'running' ? timer = setTimeout(ask, 15000) : setJob(null); },
    );
    timer = setTimeout(ask, state === 'running' ? 6000 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [key, state === 'running']);

  const busy = !!doing;
  // krótki powód stoi od razu przy koncie; dłuższy wydruk zostaje pod spodem
  const loginError = failed === 'login' && status?.installed && !status.loggedIn ? error : '';
  const inline = !!loginError && !loginError.includes('\n');
  const action = (working: boolean, off = false) => ({ className: working ? 'action spinning' : 'action', disabled: busy || off, 'aria-busy': working });
  const ready = programs.filter((item) => status?.[item.field]);
  const changed = region !== (link?.region ?? '') || app !== (link?.app ?? '') || branch !== (link?.branch ?? '');
  const pick = (label: string, value: string, empty: string, items: { id: string; name: string }[], choose: (id: string) => void, regions = false) => {
    const name = items.find((item) => item.id === value)?.name ?? value;
    return (
      <button className="pick" aria-label={`${label}: ${name || t('not chosen', 'nie wybrano', 'sin elegir')}`} aria-haspopup="listbox" disabled={busy}
        onClick={(e) => setMenu({ ...under(e.currentTarget), list: true, search: regions, items: () => items.map((item) => ({
          label: item.name, onClick: () => choose(item.id),
          ...(regions ? { icon: flag(item.id), find: country(item.id), current: item.id === value } : { checked: item.id === value }),
        })) })}>
        {regions && flag(value)}
        <span>{name || empty}</span>
        <span className="arrow">⌄</span>
      </button>
    );
  };
  const labels = { region: t('Region', 'Region', 'Región'), app: t('Application', 'Aplikacja', 'App'), branch: t('Branch', 'Gałąź', 'Rama') };
  const newApp = doing === 'create' ? (
    <Row state="now" text={t('Creating the application…', 'Tworzę aplikację…', 'Creando la aplicación…')} />
  ) : unsent ? (
    <SupabaseStep pending icon={icons.upload} title={t('Site files', 'Pliki strony', 'Archivos del sitio')}
      detail={t('They are not on GitHub yet', 'Nie ma ich jeszcze na GitHubie', 'Aún no están en GitHub')}>
      <button className="action" onClick={() => openRepo('github')}>{t('Send', 'Wyślij', 'Enviar')}</button>
    </SupabaseStep>
  ) : <>
    <SupabaseStep pending icon={icons.plus} title={t('New application', 'Nowa aplikacja', 'Nueva aplicación')}
      detail={t('The site will be public. AWS gets access to this repository through your GitHub sign-in.', 'Strona będzie publiczna. AWS dostanie dostęp do repozytorium przez Twoje logowanie do GitHuba.', 'El sitio será público. AWS accederá al repositorio con tu sesión de GitHub.')}>
      <button {...action(false)} onClick={() => void create()}>{t('Create', 'Utwórz', 'Crear')}</button>
    </SupabaseStep>
    {failed === 'create' && /repositor|github|webhook|token|not found/i.test(error) && (
      <SupabaseStep pending icon={icons.key} title={t('Access to GitHub', 'Dostęp do GitHuba', 'Acceso a GitHub')}
        detail={t('Install Amplify on GitHub for this repository, then create again', 'Zainstaluj Amplify na GitHubie dla tego repozytorium i utwórz ponownie', 'Instala Amplify en GitHub para este repositorio y vuelve a crearla')}>
        <button className="action" onClick={() => void invoke('open_url', { url: `https://github.com/apps/aws-amplify-${region}/installations/new` }).catch((e) => setError(String(e)))}>{t('Give access', 'Daj dostęp', 'Dar acceso')}</button>
      </SupabaseStep>
    )}
  </>;
  const warning = t('Agents get access to your whole AWS account, not just this app, and can incur costs.',
    'Agenci dostają dostęp do całego konta AWS, nie tylko do tej aplikacji, i mogą generować koszty.',
    'Los agentes obtienen acceso a toda tu cuenta de AWS, no solo a esta aplicación, y pueden generar costes.');
  const built = {
    ok: t('Deployed', 'Wdrożone', 'Desplegado'),
    failed: t('The last build failed', 'Ostatnie budowanie nie wyszło', 'La última compilación falló'),
    cancelled: t('The last build was cancelled', 'Ostatnie budowanie anulowano', 'La última compilación se canceló'),
    running: t('Amplify is building the site…', 'Amplify buduje stronę…', 'Amplify está compilando el sitio…'),
  };
  return (
    <article className="message" data-card="amplify">
      <Avatar name="koordo" color="" />
      <div className="body">
        <CardHeader />
        <IntegrationCard className="supabase-card">
          <div className="title">
            <Mark service="amplify" /> AWS Amplify
            <span className="info-tip" role="img" tabIndex={0} aria-label={warning} data-tip={warning}>i</span>
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>✕</button>
          </div>

          {!status ? (error ? (
            <SupabaseStep pending icon={icons.alert} title={t('Account', 'Konto', 'Cuenta')} detail={t('Could not check the account', 'Nie udało się sprawdzić konta', 'No se pudo comprobar la cuenta')}>
              <button className="action" onClick={() => void load()}>{t('Try again', 'Ponów', 'Reintentar')}</button>
            </SupabaseStep>
          ) : (
            <Row state="now" text={t('Checking sign-in…', 'Sprawdzam logowanie…', 'Comprobando la sesión…')} />
          )) : <>
            {ready.length > 0 && (!link || ready.length < programs.length) && <SupabaseStep title={t('Programs', 'Programy', 'Programas')} detail={ready.map((item) => item.name).join(', ')} />}
            {programs.filter((item) => !status[item.field]).map((item) => {
              const plan = plans[item.program];
              return (
                <SupabaseStep key={item.program} pending icon={icons.download} title={item.name} detail={installing === item
                  ? <span role="status">{t('Downloading and installing. Your system may ask for permission.', 'Trwa pobieranie i instalacja. System może poprosić o zgodę.', 'Descargando e instalando. El sistema puede pedir permiso.')}</span>
                  : item.program === 'uv' ? t('Not installed. Runs the MCP server for agents.', 'Nie zainstalowano. Uruchamia serwer MCP dla agentów.', 'No instalado. Ejecuta el servidor MCP para los agentes.')
                    : t('Not installed or too old', 'Nie zainstalowano albo za stara wersja', 'No instalado o versión antigua')}>
                  {plan ? (
                    <button {...action(installing === item)} title={plan} onClick={() => void install(item)}>{t('Install', 'Zainstaluj', 'Instalar')}</button>
                  ) : plan === null && (
                    <button className="action" disabled={busy} onClick={() => void invoke('open_url', { url: item.url }).catch((e) => setError(String(e)))}>{t('Instructions', 'Instrukcja', 'Instrucciones')} ↗</button>
                  )}
                </SupabaseStep>
              );
            })}
            {status.installed && (doing === 'login' ? (
              <SignInWait service="amplify" detail={t('Closed the page? Open it again.', 'Strona zamknięta? Otwórz ją ponownie.', '¿Cerraste la página? Ábrela de nuevo.')} />
            ) : !status.loggedIn ? (
              <SupabaseStep pending icon={loginError ? icons.alert : icons.person} title={t('Account', 'Konto', 'Cuenta')}
                detail={inline ? <span role="alert">{loginError}</span> : loginError ? t('Sign-in failed', 'Logowanie nie wyszło', 'No se pudo iniciar sesión') : t('Not signed in', 'Nie zalogowano', 'Sin iniciar sesión')}>
                <button className="action" disabled={busy} onClick={() => void login()}>{t('Sign in', 'Zaloguj', 'Iniciar sesión')}</button>
              </SupabaseStep>
            ) : <>
              {link && !editing ? <>
                <SupabaseStep pending={state !== 'ok'} icon={state === 'failed' ? icons.alert : icons.upload} title={t('Site', 'Strona', 'Sitio')}
                  detail={<span role="status">{!link.repo ? t('This application has no repository, so deploy it in the AWS console', 'Ta aplikacja nie ma repozytorium, więc wdrożysz ją w konsoli AWS', 'Esta aplicación no tiene repositorio; despliégala en la consola de AWS')
                    : job === undefined ? t('Checking the last build…', 'Sprawdzam ostatnie budowanie…', 'Comprobando la última compilación…')
                      : state ? built[state] : t('Builds the code from the repository, without changes you have not pushed', 'Buduje kod z repozytorium, bez niewysłanych zmian', 'Compila el código del repositorio, sin los cambios no enviados')}{state === 'ok' && <> · {link.url.replace('https://', '')}</>}</span>}>
                  {state === 'ok' && <Web url={link.url} />}
                  {link.repo && (
                    <button {...action(doing === 'deploy' || state === 'running', state === 'running' || job === undefined)}
                      title={t('Builds the code from the repository, without changes you have not pushed', 'Buduje kod z repozytorium, bez niewysłanych zmian', 'Compila el código del repositorio, sin los cambios no enviados')}
                      onClick={() => void deploy()}>{t('Deploy', 'Wdróż', 'Desplegar')}</button>
                  )}
                </SupabaseStep>
                <SupabaseStep title={labels.app} detail={<>{link.name} · {link.branch} · {flag(link.region)} {REGIONS[link.region]?.[0] ?? link.region}</>}>
                  <button ref={changeButton} className="action" disabled={busy} onClick={() => { setEditing(true); chooseRegion(link.region); }}>{t('Change', 'Zmień', 'Cambiar')}</button>
                </SupabaseStep>
                <AccountRow name={status.account} chosen use={() => {}} other={() => { if (!busy) void login(); }} />
                <SupabaseStep pending={!enabled} icon={icons.bolt} title={t('Agent access', 'Dostęp agentów', 'Acceso de agentes')}
                  detail={!status.uv ? t('Install uv first', 'Najpierw zainstaluj uv', 'Primero instala uv') : enabled ? t('On, whole AWS account', 'Włączony, całe konto AWS', 'Activado, toda la cuenta de AWS') : t('Off', 'Wyłączony', 'Desactivado')}>
                  <button className="action" disabled={busy || (!enabled && !status.uv)} onClick={() => access(!enabled)}>
                    {enabled ? t('Disable', 'Wyłącz', 'Desactivar') : t('Enable', 'Włącz', 'Activar')}
                  </button>
                </SupabaseStep>
              </> : <>
                {!link && <AccountRow name={status.account} chosen use={() => {}} other={() => { if (!busy) void login(); }} />}
                {link && <div className="amplify-edit">
                  <button onClick={() => void invoke('open_url', { url: consoleUrl(link.region, link) }).catch(e => setError(String(e)))}>{t('AWS console', 'Konsola AWS', 'Consola de AWS')} ↗</button>
                  <button disabled={busy} onClick={() => void save(true)}>{t('Disconnect', 'Odłącz', 'Desconectar')}</button>
                  <button autoFocus disabled={busy && doing !== 'apps' && doing !== 'branches'} onClick={() => {
                    turn.current++;
                    creating.current = false;
                    setDoing(undefined);
                    setError('');
                    setUnsent(false);
                    setEditing(false);
                    requestAnimationFrame(() => changeButton.current?.focus());
                  }}>{t('Cancel', 'Anuluj', 'Cancelar')}</button>
                </div>}
                <SupabaseStep pending={!region} icon={icons.folder} title={labels.region}
                  detail={<span className="fields">{pick(labels.region, region, t('Choose a region', 'Wybierz region', 'Elige una región'), Object.keys(REGIONS).map((id) => ({ id, name: place(id) })), chooseRegion, true)}</span>} />
                {doing === 'apps' ? (
                  <Row state="now" text={t('Loading applications…', 'Wczytuję aplikacje…', 'Cargando aplicaciones…')} />
                ) : region && !apps ? (
                  <SupabaseStep pending icon={icons.alert} title={labels.app} detail={t('Could not load applications', 'Nie udało się wczytać aplikacji', 'No se pudieron cargar las aplicaciones')}>
                    <button className="action" disabled={busy} onClick={change}>{t('Try again', 'Ponów', 'Reintentar')}</button>
                  </SupabaseStep>
                ) : apps && !apps.length && repo === null ? <>
                  <SupabaseStep pending icon={icons.upload} title={t('Repository', 'Repozytorium', 'Repositorio')}
                    detail={t('Not sent anywhere yet. Amplify takes the code from GitHub or GitLab.', 'Projekt nie jest jeszcze wysłany. Amplify bierze kod z GitHuba albo GitLaba.', 'Aún no se ha enviado. Amplify toma el código de GitHub o GitLab.')} />
                  {([['github', 'GitHub'], ['gitlab', 'GitLab']] as const).map(([site, name]) => (
                    <div className="repo-site" key={site}>
                      {site === 'github' ? <Mark service={site} /> : <TileMark service={site} />}
                      <b>{name}</b>
                      <div className="supabase-controls">
                        <button className="action quiet" aria-label={`${t('Connect', 'Połącz', 'Conectar')} ${name}`} onClick={() => openRepo(site)}>{t('Connect', 'Połącz', 'Conectar')}</button>
                      </div>
                    </div>
                  ))}
                </> : apps && !apps.length ? <>
                  {repo && <SupabaseStep title={t('Repository', 'Repozytorium', 'Repositorio')} detail={`${repo.site} · ${repo.name}`} />}
                  {repo?.site === 'GitHub' ? newApp : <SupabaseStep pending icon={icons.plus} title={labels.app}
                    detail={t('None in this region yet. Create it in the AWS console.', 'Brak w tym regionie. Utwórz ją w konsoli AWS.', 'Ninguna en esta región. Créala en la consola de AWS.')}>
                    <button className="action" disabled={busy} onClick={() => {
                      creating.current = true;
                      void invoke('open_url', { url: consoleUrl(region) }).catch((e) => setError(String(e)));
                    }}>{t('Create', 'Utwórz', 'Crear')}</button>
                  </SupabaseStep>}
                </> : apps && <>
                  <SupabaseStep pending={!link || changed} icon={icons.folder} title={labels.app}
                    detail={<>
                      <span className="fields">{pick(labels.app, app, t('Choose an application', 'Wybierz aplikację', 'Elige una aplicación'), repo?.site === 'GitHub' ? [...apps, { id: NEW, name: t('New application', 'Nowa aplikacja', 'Nueva aplicación') }] : apps, (id) => void chooseApp(id))}</span>
                      {app && branches && branches.length > 0 && <span className="fields">{pick(labels.branch, branch, t('Choose a branch', 'Wybierz gałąź', 'Elige una rama'), branches.map((id) => ({ id, name: id })), setBranch)}</span>}
                      {doing === 'branches' && <span role="status">{t('Loading branches…', 'Wczytuję gałęzie…', 'Cargando ramas…')}</span>}
                      {branches?.length === 0 && <span role="status">{t('This application has no branches yet', 'Ta aplikacja nie ma jeszcze gałęzi', 'Esta aplicación aún no tiene ramas')}</span>}
                    </>}>
                    {app === NEW ? undefined : app && !branches && !busy ? (
                      <button className="action" onClick={() => void chooseApp(app)}>{t('Try again', 'Ponów', 'Reintentar')}</button>
                    ) : (
                      <button {...action(doing === 'save', !changed || !app || !branch)} onClick={() => void save()}>{t('Connect', 'Połącz', 'Conectar')}</button>
                    )}
                  </SupabaseStep>
                  {app === NEW && newApp}
                </>}
              </>}
            </>)}
          </>}
          {error && !inline && <pre role="alert">{error}</pre>}
        </IntegrationCard>
        {menu && <Menu menu={menu} close={() => setMenu(undefined)} />}
      </div>
    </article>
  );
}
