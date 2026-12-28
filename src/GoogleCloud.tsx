import { invoke } from '@tauri-apps/api/core';
import { useEffect, useId, useRef, useState } from 'react';
import { t } from './i18n.ts';
import { Avatar } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { CardHeader, IntegrationCard } from './IntegrationCard.tsx';
import { Mark } from './Mark.tsx';
import { icons, SupabaseStep } from './SupabaseStep.tsx';

type Status = { node: boolean; installed: boolean; project?: string; account?: string; projects?: string[]; error?: string };
const requirements = [
  { program: 'node', field: 'node', name: 'Node.js 20+ / npx', url: 'https://nodejs.org/en/download' },
  { program: 'gcloud', field: 'installed', name: 'Google Cloud CLI', url: 'https://cloud.google.com/sdk/docs/install' },
] as const;
type Requirement = typeof requirements[number];

export function GoogleCloud({ folder, enabled, close }: { folder: string; enabled: boolean; close: () => void }) {
  const list = useId();
  const access = (enabled: boolean) => window.dispatchEvent(new CustomEvent('gcloud-access', { detail: { folder, enabled } }));
  const [status, setStatus] = useState<Status>();
  const [project, select] = useState('');
  const [busy, setBusy] = useState(false);
  const [installing, setInstalling] = useState<Requirement>();
  const [plans, setPlans] = useState<Partial<Record<Requirement['program'], string | null>>>({});
  const [error, fail] = useState('');
  const changed = !!status && project !== (status.project ?? '');
  const turn = useRef(0);
  const run = async (action: () => Promise<void>) => {
    turn.current++;
    setBusy(true);
    fail('');
    try { await action(); } catch (e) { fail(String(e)); } finally { setBusy(false); }
  };
  const read = async (login = false) => {
    if (login && enabled) access(false);
    const next = await invoke<Status>('gcloud_status', { folder, login });
    setStatus(next);
    select(next.project ?? '');
    fail(next.error ?? '');
    return next;
  };
  const check = (login = false) => run(async () => {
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
  const save = (id: string | null) => run(async () => {
    await invoke('gcloud_select', { folder, project: id });
    access(false);
    setStatus((current) => current && { ...current, project: id ?? undefined });
    select(id ?? '');
    window.dispatchEvent(new Event('project-changed'));
  });
  const install = (item: Requirement) => run(async () => {
    setInstalling(item);
    try {
      await invoke('install_program', { program: item.program });
    } finally {
      setInstalling(undefined);
    }
    const next = await read();
    if (!next[item.field]) fail(t(
      `Installation finished, but Koordo still cannot find ${item.name}. Restart Koordo and check again.`,
      `Instalacja zakończona, ale Koordo nadal nie wykrywa ${item.name}. Uruchom Koordo ponownie i sprawdź jeszcze raz.`,
      `La instalación terminó, pero Koordo aún no detecta ${item.name}. Reinicia Koordo y vuelve a comprobarlo.`));
  });
  const ready = requirements.filter(item => status?.[item.field]);
  return (
    <article className="message" data-card="gcloud">
      <Avatar name="koordo" color="" />
      <div className="body">
        <CardHeader />
        <IntegrationCard className="supabase-card">
          <div className="title">
            <Mark service="gcloud" /> Google Cloud CLI
            <button aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>✕</button>
          </div>
          <p className="gcloud-warning">{t('Agents can change resources and incur costs across projects accessible to the active gcloud account. The selected project is only a default.',
          'Agenci mogą zmieniać zasoby i generować koszty we wszystkich projektach dostępnych dla aktywnego konta gcloud. Wybrany projekt jest tylko domyślny.',
          'Los agentes pueden modificar recursos y generar costes en todos los proyectos de la cuenta activa de gcloud. El proyecto elegido es solo el predeterminado.')}</p>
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
                    <button className="action" title={plan} disabled={busy} onClick={() => install(item)}>
                      {active ? t('Installing…', 'Instaluję…', 'Instalando…') : t('Install', 'Zainstaluj', 'Instalar')}
                    </button>
                  ) : plan === null && (
                    <button className="action" disabled={busy} onClick={() => run(() => invoke<void>('open_url', { url: item.url }))}>
                      {t('Instructions', 'Instrukcja', 'Instrucciones')} ↗
                    </button>
                  )}
                </SupabaseStep>
              );
            })}
            {status.installed && status.node && <>
              <SupabaseStep pending={!status.account} icon={icons.person} title={t('Google account', 'Konto Google', 'Cuenta de Google')}
                detail={status.account || t('Not signed in', 'Nie zalogowano', 'Sin iniciar sesión')}>
                <button className="action" disabled={busy} onClick={() => check(true)}>
                  {status.account ? t('Switch account', 'Zmień konto', 'Cambiar cuenta') : t('Sign in', 'Zaloguj', 'Iniciar sesión')}
                </button>
              </SupabaseStep>
              {status.account && <SupabaseStep pending={!status.project || changed} icon={icons.folder} title={t('Default project', 'Domyślny projekt', 'Proyecto predeterminado')}
                detail={<>
                  <input aria-label={t('Project ID', 'ID projektu', 'ID del proyecto')} list={list} value={project} disabled={busy} placeholder="my-project-123" onChange={e => { turn.current++; select(e.target.value.trim()); }} />
                  <datalist id={list}>{status.projects?.map(id => <option key={id} value={id} />)}</datalist>
                </>}>
                {status.project && !changed
                  ? <button className="action" disabled={busy} onClick={() => save(null)}>{t('Disconnect', 'Odłącz', 'Desconectar')}</button>
                  : <button className="action" disabled={busy || !project} onClick={() => save(project)}>{t('Save', 'Zapisz', 'Guardar')}</button>}
              </SupabaseStep>}
              {status.account && status.project && <SupabaseStep pending={!enabled} icon={icons.bolt} title={t('Agent access', 'Dostęp agentów', 'Acceso de agentes')}
                detail={enabled ? t('On', 'Włączony', 'Activado') : t('Off', 'Wyłączony', 'Desactivado')}>
                <button className="action" disabled={busy || changed} onClick={() => access(!enabled)}>
                  {enabled ? t('Disable', 'Wyłącz', 'Desactivar') : t('Enable', 'Włącz', 'Activar')}
                </button>
              </SupabaseStep>}
            </>}
          </>}
          {busy && !installing && <Row state="now" text={t('Waiting for gcloud…', 'Czekam na gcloud…', 'Esperando a gcloud…')} />}
          {error && <pre role="alert">{error}</pre>}
        </IntegrationCard>
      </div>
    </article>
  );
}
