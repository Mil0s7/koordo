import { rendered } from './diagnostics.ts';
// Karta Supabase w czacie: logowanie przez przeglądarkę z kodem, wybór istniejącego projektu albo założenie nowego, po Twoim kliknięciu.
import { invoke } from './invoke.ts';
import { useState, useEffect } from 'react';
import { CardHeader, IntegrationCard } from './IntegrationCard.tsx';
import { AccountRow, useAccount } from './Account.tsx';
import { Avatar, Web } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { loginAsked, SupabaseLogin } from './SupabaseLogin.tsx';
import { mailAsked, SupabaseMail } from './SupabaseMail.tsx';
import { icons, SupabaseStep } from './SupabaseStep.tsx';
import { t } from './i18n.ts';
import { KeyStep } from './KeyStep.tsx';
import { Mark } from './Mark.tsx';
import { Menu, type MenuState, under } from './Menu.tsx';
import { mainOf } from './state.ts';

type Project = { id: string; name: string };
type Status = { projects: Project[] | null; account: string | null; linked: Project | null };

export function Supabase({ folder, close }: { folder: string; close: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [doing, setDoing] = useState<'' | 'login' | 'connect' | 'create'>('');
  const [error, setError] = useState('');
  // który krok się nie udał, żeby to przy nim stanął krzyżyk
  const [broke, setBroke] = useState('');
  // jest adres: przeglądarka otwarta, czekamy na kod
  const [url, setUrl] = useState('');
  const [code, setCode] = useState('');
  const [pick, setPick] = useState('');
  const [name, setName] = useState('');
  const [changing, setChanging] = useState(false);
  const [accountSelected, use] = useAccount('supabase', folder);
  const chosen = accountSelected || !!status?.linked;
  const [other, setOther] = useState(false);
  const [menu, setMenu] = useState<MenuState>();

  const read = () => invoke<Status>('supabase_status', { folder }).then(setStatus);
  const load = () => {
    setError('');
    void read().catch((e) => setError(String(e)));
  };
  useEffect(load, [folder]);

  const run = (step: 'login' | 'connect' | 'create', action: () => Promise<unknown>) => {
    setDoing(step);
    setError('');
    setBroke('');
    action()
      .then(async (result) => {
        await read();
        setCode('');
        setUrl('');
        setChanging(false);
        if (step === 'login') (setOther(false), use());
        if (step !== 'login') {
          window.dispatchEvent(new Event('project-changed'));
          // ślad na czacie, jak przy wdrożeniu na Cloudflare
          window.dispatchEvent(new CustomEvent('supabase-linked', { detail: { folder, name: (result as Project).name, created: step === 'create' } }));
          // przy krokach maili połączenie projektu to dopiero początek
          if (!mailAsked.has(mainOf(folder)) && !loginAsked.has(mainOf(folder))) setTimeout(close, 4000);
        }
      })
      // np. projekt założył się, ale połączenie nie wyszło: odświeżona lista pokazuje go do wybrania
      .catch((e) => (setError(String(e)), setBroke(step), void read().catch(() => {})))
      .finally(() => setDoing(''));
  };
  // zamknięta karta kończy czekające CLI
  useEffect(() => () => void invoke('supabase_login_cancel'), []);
  const open = (address: string) => invoke('open_url', { url: address }).catch((e) => setError(String(e)));
  const start = () => {
    setDoing('login');
    setError('');
    setUrl('');
    invoke<string>('supabase_login_start')
      .then((found) => (setUrl(found), open(found)))
      .catch((e) => setError(String(e)))
      .finally(() => setDoing(''));
  };
  const confirm = () => code.trim() && run('login', () => invoke('supabase_login_code', { code }).finally(() => setUrl('')));
  const projects = status?.projects ?? [];
  const choice = pick || projects[0]?.id || '';
  const linked = status?.linked && !changing ? status.linked : null;
  const form = !!status && (!status.projects || other);

  return (
    <article className="message" data-card="supabase">
      <Avatar name="koordo" color="" />
      <div className="body">
        <CardHeader />
        <IntegrationCard className="supabase-card">
          <div className="title">
            <Mark service="supabase" />
            Supabase
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>

          {!status && error ? (
            <SupabaseStep pending icon={icons.alert} title={t('Account', 'Konto', 'Cuenta')} detail={t('Could not check the account', 'Nie udało się sprawdzić konta', 'No se pudo comprobar la cuenta')}>
              <button className="action" onClick={load}>
                {t('Try again', 'Ponów', 'Reintentar')}
              </button>
            </SupabaseStep>
          ) : !status ? (
            <Row state="now" text={t('Checking sign-in…', 'Sprawdzam logowanie…', 'Comprobando la sesión…')} />
          ) : status.projects && !form ? (
            <AccountRow name={status.account} chosen={chosen} use={use} other={() => setOther(true)} />
          ) : url ? (
            <SupabaseStep pending icon={error ? icons.alert : icons.key} title={t('Enter the code from the browser', 'Wpisz kod z przeglądarki', 'Escribe el código del navegador')}
              detail={<span className="fields">
                <input autoFocus aria-label={t('Code', 'Kod', 'Código')} placeholder={t('Code', 'Kod', 'Código')} value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && confirm()} />
              </span>}>
              <button className="action quiet" onClick={() => open(url)}>
                {t('Open page', 'Otwórz stronę', 'Abrir página')}
              </button>
              <button className={doing === 'login' ? 'action spinning' : 'action'} aria-busy={doing === 'login'} disabled={!code.trim() || doing === 'login'} onClick={confirm}>
                {t('Confirm', 'Potwierdź', 'Confirmar')}
              </button>
            </SupabaseStep>
          ) : (
            <SupabaseStep pending icon={error ? icons.alert : icons.person} title={t('Account', 'Konto', 'Cuenta')} detail={error ? t('Sign-in failed', 'Logowanie nie wyszło', 'No se pudo iniciar sesión') : t('Not signed in', 'Nie zalogowano', 'Sin iniciar sesión')}>
              <button className={doing === 'login' ? 'action spinning' : 'action'} aria-busy={doing === 'login'} disabled={doing === 'login'} onClick={start}>
                {t('Sign in', 'Zaloguj', 'Iniciar sesión')}
              </button>
            </SupabaseStep>
          )}

          {status?.projects && !form && chosen &&
            (linked ? (
              <SupabaseStep title={t('Project', 'Projekt', 'Proyecto')} detail={linked.name}>
                <Web url={`https://supabase.com/dashboard/project/${linked.id}`} />
                <button className="action" onClick={() => setChanging(true)}>
                  {t('Change', 'Zmień', 'Cambiar')}
                </button>
              </SupabaseStep>
            ) : (
              <>
                {projects.length > 0 && (
                  <SupabaseStep pending icon={broke === 'connect' ? icons.alert : icons.folder} title={t('Use an existing project', 'Użyj istniejącego projektu', 'Usar un proyecto existente')}
                    detail={<span className="fields">
                      <button
                        className="pick"
                        aria-label={t('Project', 'Projekt', 'Proyecto')}
                        aria-haspopup="listbox"
                        onClick={(e) => {
                          setMenu({ ...under(e.currentTarget), list: true, items: () => projects.map((p) => ({ label: p.name, checked: p.id === choice, onClick: () => setPick(p.id) })) });
                        }}
                      >
                        <span>{projects.find((p) => p.id === choice)?.name}</span>
                        <span className="arrow">⌄</span>
                      </button>
                    </span>}>
                    <button className={doing === 'connect' ? 'action spinning' : 'action'} aria-busy={doing === 'connect'} disabled={doing !== ''} onClick={() => run('connect', () => invoke('supabase_connect', { folder, id: choice }))}>
                      {t('Connect', 'Połącz', 'Conectar')}
                    </button>
                  </SupabaseStep>
                )}
                <SupabaseStep pending icon={broke === 'create' ? icons.alert : icons.plus} title={projects.length ? t('Or a new project', 'Albo nowy projekt', 'O un proyecto nuevo') : t('New project', 'Nowy projekt', 'Proyecto nuevo')}
                  detail={<span className="fields">
                    <input aria-label={t('Project name', 'Nazwa projektu', 'Nombre del proyecto')} placeholder={t('Project name', 'Nazwa projektu', 'Nombre del proyecto')} value={name} onChange={(e) => setName(e.target.value)} />
                  </span>}>
                  <button className={`action${projects.length ? ' quiet' : ''}${doing === 'create' ? ' spinning' : ''}`} aria-busy={doing === 'create'} disabled={!name.trim() || doing !== ''} onClick={() => run('create', () => invoke('supabase_create', { folder, name }))}>
                    {t('Create', 'Utwórz', 'Crear')}
                  </button>
                </SupabaseStep>
              </>
            ))}

          {status?.projects && !form && chosen && linked && <KeyStep service="supabase" title="Supabase" folder={folder} again={() => (setOther(true), start())} />}
          {status?.projects && !form && chosen && linked && <SupabaseMail key={linked.id} folder={folder} id={linked.id} />}
          {status?.projects && !form && chosen && linked && <SupabaseLogin key={`login-${linked.id}`} folder={folder} id={linked.id} />}

          {error && <pre ref={el => rendered(el)}>{error}</pre>}
        </IntegrationCard>
        {menu && <Menu menu={menu} close={() => setMenu(undefined)} />}
      </div>
    </article>
  );
}
