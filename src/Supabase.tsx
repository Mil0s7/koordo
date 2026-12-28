// Karta Supabase w czacie: logowanie przez przeglądarkę z kodem, wybór istniejącego projektu albo założenie nowego, po Twoim kliknięciu.
import { invoke } from '@tauri-apps/api/core';
import { useState, useEffect } from 'react';
import { IntegrationCard } from './IntegrationCard.tsx';
import { AccountRow, useAccount } from './Account.tsx';
import { Avatar, Web } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { mailAsked, SupabaseMail } from './SupabaseMail.tsx';
import { SupabaseStep } from './SupabaseStep.tsx';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';
import { Menu, type MenuState } from './Menu.tsx';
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
          if (!mailAsked.has(mainOf(folder))) setTimeout(close, 4000);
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
        <header>
          <strong>koordo</strong>
        </header>
        <IntegrationCard className="supabase-card">
          <div className="title">
            <Mark service="supabase" />
            Supabase
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>

          {!status && error ? (
            <Row state="failed" text={t('Could not load Supabase', 'Nie udało się wczytać Supabase', 'No se pudo cargar Supabase')}>
              <button className="action" onClick={load}>{t('Try again', 'Spróbuj ponownie', 'Reintentar')}</button>
            </Row>
          ) : !status ? (
            <Row state="now" text={t('Checking sign-in…', 'Sprawdzam logowanie…', 'Comprobando la sesión…')} />
          ) : status.projects && !form && chosen ? (
            <SupabaseStep title={t('Account', 'Konto', 'Cuenta')} detail={status.account || t('Signed in', 'Zalogowano', 'Sesión iniciada')}>
              <button className="action" onClick={() => setOther(true)}>{t('Another account', 'Inne konto', 'Otra cuenta')}</button>
            </SupabaseStep>
          ) : status.projects && !form ? (
            <AccountRow name={status.account} chosen={chosen} use={use} other={() => setOther(true)} />
          ) : (
            <>
              <Row state={doing === 'login' ? 'now' : error ? 'failed' : 'wait'} text={url ? t('Enter the code from the browser', 'Wpisz kod z przeglądarki', 'Escribe el código del navegador') : t('Sign in to your account', 'Zaloguj się na swoje konto', 'Inicia sesión en tu cuenta')}>
                {!url && (
                  <button className="action" disabled={doing === 'login'} onClick={start}>
                    {t('Sign in', 'Zaloguj', 'Iniciar sesión')}
                  </button>
                )}
              </Row>
              {url && (
                <div className="fields">
                  <input autoFocus aria-label={t('Code', 'Kod', 'Código')} placeholder={t('Code', 'Kod', 'Código')} value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && confirm()} />
                  <button className="action" onClick={() => open(url)}>
                    {t('Open page', 'Otwórz stronę', 'Abrir página')}
                  </button>
                  <button className="action" disabled={!code.trim() || doing === 'login'} onClick={confirm}>
                    {t('Confirm', 'Potwierdź', 'Confirmar')}
                  </button>
                </div>
              )}
            </>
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
                  <>
                    <Row state={doing === 'connect' ? 'now' : broke === 'connect' ? 'failed' : 'wait'} text={t('Use an existing project', 'Użyj istniejącego projektu', 'Usar un proyecto existente')} />
                    <div className="fields">
                      <button
                        className="pick"
                        aria-label={t('Project', 'Projekt', 'Proyecto')}
                        aria-haspopup="menu"
                        onClick={(e) => {
                          const box = e.currentTarget.getBoundingClientRect();
                          setMenu({ x: box.left, y: box.bottom + 4, anchor: box, items: () => projects.map((p) => ({ label: p.name, checked: p.id === choice, onClick: () => setPick(p.id) })) });
                        }}
                      >
                        <span>{projects.find((p) => p.id === choice)?.name}</span>
                        <span className="arrow">⌄</span>
                      </button>
                      <button className="action" disabled={doing !== ''} onClick={() => run('connect', () => invoke('supabase_connect', { folder, id: choice }))}>
                        {t('Connect', 'Połącz', 'Conectar')}
                      </button>
                    </div>
                  </>
                )}
                <Row state={doing === 'create' ? 'now' : broke === 'create' ? 'failed' : 'wait'} text={t('Or create a new project', 'Albo załóż nowy projekt', 'O crea un proyecto nuevo')} />
                <div className="fields">
                  <input aria-label={t('Project name', 'Nazwa projektu', 'Nombre del proyecto')} placeholder={t('Project name', 'Nazwa projektu', 'Nombre del proyecto')} value={name} onChange={(e) => setName(e.target.value)} />
                  <button className="action" disabled={!name.trim() || doing !== ''} onClick={() => run('create', () => invoke('supabase_create', { folder, name }))}>
                    {t('Create', 'Załóż', 'Crear')}
                  </button>
                </div>
              </>
            ))}

          {status?.projects && !form && chosen && linked && <SupabaseMail key={linked.id} folder={folder} id={linked.id} />}

          {error && <pre>{error}</pre>}
        </IntegrationCard>
        {menu && <Menu menu={menu} close={() => setMenu(undefined)} />}
      </div>
    </article>
  );
}
