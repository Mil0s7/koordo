// Karta Firebase w czacie: logowanie przez przeglądarkę, wybór projektu i dostęp agentów do jego danych.
import { invoke } from './invoke.ts';
import { useEffect, useRef, useState } from 'react';
import { AccountRow, SignInWait } from './Account.tsx';
import { Avatar, Web } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { FirebaseSetup } from './FirebaseSetup.tsx';
import { t } from './i18n.ts';
import { CardHeader, IntegrationCard } from './IntegrationCard.tsx';
import { Mark } from './Mark.tsx';
import { Menu, type MenuState, under } from './Menu.tsx';
import { icons, SupabaseStep } from './SupabaseStep.tsx';

type Status = { loggedIn: boolean; connected: boolean; account?: string | null; project?: string | null };
type Item = { id: string; name: string };

export function Firebase({ folder, enabled, close }: { folder: string; enabled: boolean; close: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [projects, setProjects] = useState<Item[]>();
  const [picked, setPicked] = useState('');
  const [doing, setDoing] = useState<'login' | 'projects' | 'save' | 'create'>();
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  // nieudane zakładanie: przy nim stoi ostrzeżenie i odnośnik do konsoli
  const [broke, setBroke] = useState(false);
  const [menu, setMenu] = useState<MenuState>();
  // odpowiedź dla poprzedniego folderu albo konta już się nie liczy
  const turn = useRef(0);

  const load = async (login = false) => {
    const mine = ++turn.current;
    const current = () => mine === turn.current;
    setError('');
    setBroke(false);
    setProjects(undefined);
    setDoing(login ? 'login' : undefined);
    try {
      if (login) await invoke('firebase_login');
    } catch (e) {
      if (current()) setError(String(e));
    }
    try {
      const next = await invoke<Status>('firebase_status', { folder });
      if (!current()) return;
      setStatus(next);
      setPicked(next.project ?? '');
      setDoing(next.loggedIn ? 'projects' : undefined);
      if (!next.loggedIn) return;
      const found = await invoke<Item[]>('firebase_projects');
      if (current()) setProjects(found);
    } catch (e) {
      if (current()) setError(String(e));
    } finally {
      if (current()) setDoing(undefined);
    }
  };
  useEffect(() => {
    setStatus(undefined);
    void load();
    return () => void turn.current++;
  }, [folder]);

  // projekt z listy albo nowy, o wpisanej nazwie
  const save = async (create = false) => {
    const mine = ++turn.current;
    setDoing(create ? 'create' : 'save');
    setError('');
    setBroke(false);
    try {
      const made = create ? await invoke<Item>('firebase_create', { folder, name }) : undefined;
      if (!made) await invoke('firebase_select', { folder, project: picked });
      window.dispatchEvent(new Event('project-changed'));
      window.dispatchEvent(new CustomEvent('oauth-linked', { detail: { folder, service: 'firebase', title: 'Firebase' } }));
      if (mine !== turn.current) return;
      if (made) {
        setProjects((all) => [...(all ?? []), made]);
        setPicked(made.id);
        setName('');
      }
      setStatus((old) => old && { ...old, project: made?.id ?? picked, connected: true });
    } catch (e) {
      if (mine !== turn.current) return;
      setError(String(e));
      setBroke(create);
    } finally {
      if (mine === turn.current) setDoing(undefined);
    }
  };

  const title = (id: string) => {
    const name = projects?.find((p) => p.id === id)?.name;
    return name && name !== id ? `${name} (${id})` : id;
  };
  const changed = picked !== (status?.project ?? '');
  const hidden = !!projects && !!picked && !projects.some((p) => p.id === picked);
  const label = t('Firebase project', 'Projekt Firebase', 'Proyecto de Firebase');
  const warning = t('Agents read and change live data of this project. The Google sign-in itself covers the whole account.',
    'Agenci czytają i zmieniają prawdziwe dane tego projektu. Samo logowanie Google obejmuje całe konto.',
    'Los agentes leen y modifican datos reales de este proyecto. El inicio de sesión de Google abarca toda la cuenta.');
  return (
    <article className="message" data-card="firebase">
      <Avatar name="koordo" color="" />
      <div className="body">
        <CardHeader />
        <IntegrationCard className="supabase-card">
          <div className="title">
            <Mark service="firebase" /> Firebase
            <span className="info-tip" role="img" tabIndex={0} aria-label={warning} data-tip={warning}>i</span>
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>✕</button>
          </div>

          {doing === 'login' ? (
            <SignInWait service="firebase" detail={t('Closed the page? Open it again.', 'Strona zamknięta? Otwórz ją ponownie.', '¿Cerraste la página? Ábrela de nuevo.')} />
          ) : !status ? (error ? (
            <SupabaseStep pending icon={icons.alert} title={t('Account', 'Konto', 'Cuenta')} detail={t('Could not check the account', 'Nie udało się sprawdzić konta', 'No se pudo comprobar la cuenta')}>
              <button className="action" onClick={() => void load()}>{t('Try again', 'Ponów', 'Reintentar')}</button>
            </SupabaseStep>
          ) : (
            <Row state="now" text={t('Checking sign-in…', 'Sprawdzam logowanie…', 'Comprobando la sesión…')} />
          )) : !status.loggedIn ? (
            <SupabaseStep pending icon={error ? icons.alert : icons.person} title={t('Account', 'Konto', 'Cuenta')}
              detail={error ? t('Sign-in failed', 'Logowanie nie wyszło', 'No se pudo iniciar sesión') : t('Not signed in', 'Nie zalogowano', 'Sin iniciar sesión')}>
              <button className="action" onClick={() => void load(true)}>{t('Sign in', 'Zaloguj', 'Iniciar sesión')}</button>
            </SupabaseStep>
          ) : (
            <>
              <AccountRow name={status.account} chosen use={() => {}} other={() => void load(true)} />
              {doing === 'projects' ? (
                <Row state="now" text={t('Loading projects…', 'Wczytuję projekty…', 'Cargando proyectos…')} />
              ) : !projects ? (
                <SupabaseStep pending icon={icons.alert} title={label} detail={status.project || t('Could not load projects', 'Nie udało się wczytać projektów', 'No se pudieron cargar los proyectos')}>
                  <button className="action" onClick={() => void load()}>{t('Try again', 'Ponów', 'Reintentar')}</button>
                </SupabaseStep>
              ) : (projects.length > 0 || status.project) && (
                <SupabaseStep pending={!status.project || changed || hidden} icon={hidden ? icons.alert : icons.folder} title={label}
                  detail={<>
                    <span className="fields">
                      <button className="pick" aria-label={`${label}: ${picked ? title(picked) : t('not chosen', 'nie wybrano', 'sin elegir')}`} aria-haspopup="listbox" disabled={!!doing}
                        onClick={(e) => setMenu({ ...under(e.currentTarget), list: true, items: () => projects.map(({ id }) => ({ label: title(id), checked: id === picked, onClick: () => setPicked(id) })) })}>
                        <span>{picked ? title(picked) : t('Choose a project', 'Wybierz projekt', 'Elige un proyecto')}</span>
                        <span className="arrow">⌄</span>
                      </button>
                    </span>
                    {hidden && <span role="status">{t('This account cannot see this project', 'To konto nie widzi tego projektu', 'Esta cuenta no ve este proyecto')}</span>}
                  </>}>
                  {changed ? (
                    <button className={doing === 'save' ? 'action spinning' : 'action'} aria-busy={doing === 'save'} disabled={!!doing || !picked} onClick={() => void save()}>
                      {t('Connect', 'Połącz', 'Conectar')}
                    </button>
                  ) : status.project && <Web url={`https://console.firebase.google.com/project/${status.project}`} />}
                </SupabaseStep>
              )}
              {doing !== 'projects' && projects && (!status.project || hidden) && (
                <SupabaseStep pending icon={broke ? icons.alert : icons.plus} title={projects.length ? t('Or a new project', 'Albo nowy projekt', 'O un proyecto nuevo') : t('New project', 'Nowy projekt', 'Proyecto nuevo')}
                  detail={<>
                    <span className="fields">
                      <input aria-label={t('Project name', 'Nazwa projektu', 'Nombre del proyecto')} placeholder={t('Project name', 'Nazwa projektu', 'Nombre del proyecto')} maxLength={30} disabled={!!doing} value={name}
                        onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !!name.trim() && void save(true)} />
                    </span>
                    {doing === 'create' && <span role="status">{t('Google is creating the project…', 'Google zakłada projekt…', 'Google está creando el proyecto…')}</span>}
                  </>}>
                  {broke && <Web url="https://console.firebase.google.com/?forceCheckTos=true" />}
                  <button className={`action${projects.length ? ' quiet' : ''}${doing === 'create' ? ' spinning' : ''}`} aria-busy={doing === 'create'} disabled={!!doing || !name.trim()} onClick={() => void save(true)}>
                    {t('Create', 'Utwórz', 'Crear')}
                  </button>
                </SupabaseStep>
              )}
              {status.connected && status.project && projects && !changed && !hidden && <FirebaseSetup key={`${folder} ${status.project}`} folder={folder} project={status.project} />}
              {status.connected && (
                <SupabaseStep pending={!enabled} icon={icons.bolt} title={t('Agent access', 'Dostęp agentów', 'Acceso de agentes')} detail={enabled ? t('On', 'Włączony', 'Activado') : t('Off', 'Wyłączony', 'Desactivado')}>
                  <button className="action" disabled={!!doing || changed} onClick={() => window.dispatchEvent(new CustomEvent('firebase-access', { detail: { folder, enabled: !enabled } }))}>
                    {enabled ? t('Disable', 'Wyłącz', 'Desactivar') : t('Enable', 'Włącz', 'Activar')}
                  </button>
                </SupabaseStep>
              )}
            </>
          )}
          {error && <pre role="alert">{error}</pre>}
        </IntegrationCard>
        {menu && <Menu menu={menu} close={() => setMenu(undefined)} />}
      </div>
    </article>
  );
}
