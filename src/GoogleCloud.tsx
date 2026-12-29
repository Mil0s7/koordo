import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { t } from './i18n.ts';
import { Avatar } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { CardHeader, IntegrationCard } from './IntegrationCard.tsx';
import { Mark } from './Mark.tsx';
import { Menu, type MenuState, under } from './Menu.tsx';
import { icons, SupabaseStep } from './SupabaseStep.tsx';

type Status = { node: boolean; installed: boolean; project?: string; account?: string; projects?: string[]; error?: string };
const requirements = [
  { program: 'node', field: 'node', name: 'Node.js 20+ / npx', url: 'https://nodejs.org/en/download' },
  { program: 'gcloud', field: 'installed', name: 'Google Cloud CLI', url: 'https://cloud.google.com/sdk/docs/install' },
] as const;
type Requirement = typeof requirements[number];

export function GoogleCloud({ folder, enabled, close }: { folder: string; enabled: boolean; close: () => void }) {
  const [menu, setMenu] = useState<MenuState>();
  const access = (enabled: boolean) => window.dispatchEvent(new CustomEvent('gcloud-access', { detail: { folder, enabled } }));
  const [status, setStatus] = useState<Status>();
  const [project, select] = useState('');
  // which button is working; its spinner is the only progress sign
  const [doing, setDoing] = useState<'check' | 'install' | 'login' | 'save' | 'open'>();
  const busy = !!doing;
  const [installing, setInstalling] = useState<Requirement>();
  const [plans, setPlans] = useState<Partial<Record<Requirement['program'], string | null>>>({});
  const [error, fail] = useState('');
  const changed = !!status && project !== (status.project ?? '');
  const turn = useRef(0);
  const run = async (what: NonNullable<typeof doing>, action: () => Promise<void>) => {
    turn.current++;
    setDoing(what);
    fail('');
    try { await action(); } catch (e) { fail(String(e)); } finally { setDoing(undefined); }
  };
  const read = async (login = false) => {
    if (login && enabled) access(false);
    const next = await invoke<Status>('gcloud_status', { folder, login });
    setStatus(next);
    select(next.project ?? '');
    fail(next.error ?? '');
    return next;
  };
  const check = (login = false) => run(login ? 'login' : 'check', async () => {
    const next = await read(login);
    await Promise.all(requirements.filter(item => !next[item.field]).map(async ({ program }) => {
      const plan = await invoke<string | null>('install_plan', { program });
      setPlans(current => ({ ...current, [program]: plan }));
    }));
  });
  useEffect(() => { void check(); }, [folder]);
  // Setup may finish outside Koordo: look again on return, but never overwrite what was clicked or typed meanwhile.
  useEffect(() => {
    const again = async () => {
      if (busy || changed || (status?.project && !status.error)) return;
      const mine = ++turn.current;
      const next = await invoke<Status>('gcloud_status', { folder, login: false }).catch(() => undefined);
      if (!next || mine !== turn.current) return;
      setStatus(next);
      select(next.project ?? '');
      fail(current => !status || current === (status.error ?? '') ? next.error ?? '' : current);
    };
    window.addEventListener('focus', again);
    return () => {
      window.removeEventListener('focus', again);
    };
  });
  const save = (id: string | null) => run('save', async () => {
    await invoke('gcloud_select', { folder, project: id });
    access(false);
    setStatus((current) => current && { ...current, project: id ?? undefined });
    select(id ?? '');
    window.dispatchEvent(new Event('project-changed'));
  });
  const install = (item: Requirement) => run('install', async () => {
    setInstalling(item);
    // the installer also fails when the program is already there, so what counts is whether Koordo finds it
    const problem = await invoke('install_program', { program: item.program }).then(() => '', String).finally(() => setInstalling(undefined));
    const next = await read();
    if (!next[item.field]) fail(problem || t(
      `Installation finished, but Koordo still cannot find ${item.name}. Restart Koordo and check again.`,
      `Instalacja zakończona, ale Koordo nadal nie wykrywa ${item.name}. Uruchom Koordo ponownie i sprawdź jeszcze raz.`,
      `La instalación terminó, pero Koordo aún no detecta ${item.name}. Reinicia Koordo y vuelve a comprobarlo.`));
  });
  const action = (working: boolean, off = false) => ({ className: working ? 'action spinning' : 'action', disabled: busy || off, 'aria-busy': working });
  const ready = requirements.filter(item => status?.[item.field]);
  const warning = t('Agents will have access to all projects in this Google account and can incur costs.',
    'Agenci będą mieć dostęp do wszystkich projektów tego konta Google i mogą generować koszty.',
    'Los agentes tendrán acceso a todos los proyectos de esta cuenta de Google y pueden generar costes.');
  return (
    <article className="message" data-card="gcloud">
      <Avatar name="koordo" color="" />
      <div className="body">
        <CardHeader />
        <IntegrationCard className="supabase-card">
          <div className="title">
            <Mark service="gcloud" /> Google Cloud CLI
            <span className="info-tip" role="img" tabIndex={0} aria-label={warning} data-tip={warning}>i</span>
            <button aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>✕</button>
          </div>
          {status && <>
            {ready.length > 0 && <SupabaseStep title={t('Programs', 'Programy', 'Programas')} detail={ready.map(item => item.name).join(', ')} />}
            {requirements.filter(item => !status[item.field]).map(item => {
              const plan = plans[item.program];
              const active = installing === item;
              return (
                <SupabaseStep key={item.program} pending icon={icons.download} title={item.name} detail={active
                  ? <span role="status">{t('Downloading and installing. Your system may ask for permission.', 'Trwa pobieranie i instalacja. System może poprosić o zgodę.', 'Descargando e instalando. El sistema puede pedir permiso.')}</span>
                  : t('Not installed', 'Nie zainstalowano', 'No instalado')}>
                  {plan ? (
                    <button {...action(active)} title={plan} onClick={() => install(item)}>
                      {t('Install', 'Zainstaluj', 'Instalar')}
                    </button>
                  ) : plan === null && (
                    <button className="action" disabled={busy} onClick={() => run('open', () => invoke<void>('open_url', { url: item.url }))}>
                      {t('Instructions', 'Instrukcja', 'Instrucciones')} ↗
                    </button>
                  )}
                </SupabaseStep>
              );
            })}
            {status.installed && status.node && <>
              <SupabaseStep pending={!status.account} icon={icons.person} title={t('Google account', 'Konto Google', 'Cuenta de Google')}
                detail={doing === 'login'
                  ? <span role="status">{t('Finish signing in in your browser…', 'Dokończ logowanie w przeglądarce…', 'Termina de iniciar sesión en el navegador…')}</span>
                  : status.account || t('Not signed in', 'Nie zalogowano', 'Sin iniciar sesión')}>
                <button {...action(doing === 'login')} onClick={() => check(true)}>
                  {status.account ? t('Switch account', 'Zmień konto', 'Cambiar cuenta') : t('Sign in', 'Zaloguj', 'Iniciar sesión')}
                </button>
              </SupabaseStep>
              {status.account && <SupabaseStep pending={!status.project || changed} icon={icons.folder} title={t('Default project', 'Domyślny projekt', 'Proyecto predeterminado')}
                detail={<span className="fields">
                  <button className="pick" aria-label={`${t('Default project', 'Domyślny projekt', 'Proyecto predeterminado')}: ${project || t('not chosen', 'nie wybrano', 'sin elegir')}`} aria-haspopup="listbox" disabled={busy} onClick={e => {
                    const box = e.currentTarget.getBoundingClientRect();
                    // typing an ID stays possible: the list may be empty or miss a new project
                    const choose = (id: string) => { turn.current++; select(id); };
                    setMenu({ ...under(e.currentTarget), list: true, custom: choose, items: () => (status.projects ?? []).map(id => ({ label: id, checked: id === project, onClick: () => choose(id) })) });
                  }}>
                    <span>{project || t('Choose a project', 'Wybierz projekt', 'Elige un proyecto')}</span>
                    <span className="arrow">⌄</span>
                  </button>
                </span>}>
                {status.project && !changed
                  ? <button {...action(doing === 'save')} onClick={() => save(null)}>{t('Disconnect', 'Odłącz', 'Desconectar')}</button>
                  : <button {...action(doing === 'save', !project)} onClick={() => save(project)}>{t('Save', 'Zapisz', 'Guardar')}</button>}
              </SupabaseStep>}
              {status.account && status.project && <SupabaseStep pending={!enabled} icon={icons.bolt} title={t('Agent access', 'Dostęp agentów', 'Acceso de agentes')}
                detail={enabled ? t('On', 'Włączony', 'Activado') : t('Off', 'Wyłączony', 'Desactivado')}>
                <button className="action" disabled={busy || changed} onClick={() => access(!enabled)}>
                  {enabled ? t('Disable', 'Wyłącz', 'Desactivar') : t('Enable', 'Włącz', 'Activar')}
                </button>
              </SupabaseStep>}
            </>}
          </>}
          {!status && busy && <Row state="now" text={t('Checking Google Cloud…', 'Sprawdzam Google Cloud…', 'Comprobando Google Cloud…')} />}
          {error && <pre role="alert">{error}</pre>}
        </IntegrationCard>
        {menu && <Menu menu={menu} close={() => setMenu(undefined)} />}
      </div>
    </article>
  );
}
