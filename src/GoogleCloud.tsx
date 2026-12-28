import { invoke } from '@tauri-apps/api/core';
import { useEffect, useId, useState } from 'react';
import { t } from './i18n.ts';
import { Avatar } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { IntegrationCard } from './IntegrationCard.tsx';
import { Mark } from './Mark.tsx';

type Status = { node: boolean; installed: boolean; project?: string; account?: string; projects?: string[]; error?: string };

export function GoogleCloud({ folder, enabled, close }: { folder: string; enabled: boolean; close: () => void }) {
  const list = useId();
  const access = (enabled: boolean) => window.dispatchEvent(new CustomEvent('gcloud-access', { detail: { folder, enabled } }));
  const [status, setStatus] = useState<Status>();
  const [project, select] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState('');
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    fail('');
    try { await action(); } catch (e) { fail(String(e)); } finally { setBusy(false); }
  };
  const check = (login = false) => run(async () => {
    if (login && enabled) access(false);
    const next = await invoke<Status>('gcloud_status', { folder, login });
    setStatus(next);
    select(next.project ?? '');
    fail(next.error ?? '');
  });
  useEffect(() => { void check(); }, [folder]);
  const save = (id: string | null) => run(async () => {
    await invoke('gcloud_select', { folder, project: id });
    access(false);
    setStatus((current) => current && { ...current, project: id ?? undefined });
    select(id ?? '');
    window.dispatchEvent(new Event('project-changed'));
  });
  const install = (url: string) => run(() => invoke<void>('open_url', { url }));
  return (
    <article className="message" data-card="gcloud">
      <Avatar name="koordo" color="" />
      <div className="body">
        <header><strong>koordo</strong></header>
        <IntegrationCard>
          <div className="title">
            <Mark service="gcloud" /> Google Cloud CLI
            <button aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>✕</button>
          </div>
          <p className="gcloud-warning">{t('Agents can change resources and incur costs across projects accessible to the active gcloud account. The selected project is only a default.',
          'Agenci mogą zmieniać zasoby i generować koszty we wszystkich projektach dostępnych dla aktywnego konta gcloud. Wybrany projekt jest tylko domyślny.',
          'Los agentes pueden modificar recursos y generar costes en todos los proyectos de la cuenta activa de gcloud. El proyecto elegido es solo el predeterminado.')}</p>
          {status && <>
            <Row state={status.node ? 'done' : 'wait'} text="Node.js 20+ / npx">
              {!status.node && <button className="action" disabled={busy} onClick={() => install('https://nodejs.org/en/download')}>{t('Install', 'Zainstaluj', 'Instalar')} ↗</button>}
            </Row>
            <Row state={status.installed ? 'done' : 'wait'} text="Google Cloud CLI">
              {!status.installed && <button className="action" disabled={busy} onClick={() => install('https://cloud.google.com/sdk/docs/install')}>{t('Install', 'Zainstaluj', 'Instalar')} ↗</button>}
            </Row>
            {(!status.node || !status.installed) && <small>{t('Restart Koordo after installation.', 'Po instalacji uruchom Koordo ponownie.', 'Reinicia Koordo tras la instalación.')}</small>}
            {status.installed && status.node && <>
              <Row state={status.account ? 'done' : 'wait'} text={status.account || t('Google account', 'Konto Google', 'Cuenta de Google')}>
                <button className="action" disabled={busy} onClick={() => check(true)}>
                  {status.account ? t('Switch account', 'Zmień konto', 'Cambiar cuenta') : t('Sign in', 'Zaloguj', 'Iniciar sesión')}
                </button>
              </Row>
              {status.account && <>
                <Row state={status.project ? 'done' : 'wait'} text={t('Default project ID', 'ID domyślnego projektu', 'ID del proyecto predeterminado')} />
                <div className="fields">
                  <input aria-label={t('Project ID', 'ID projektu', 'ID del proyecto')} list={list} value={project} disabled={busy} placeholder="my-project-123" onChange={e => select(e.target.value.trim())} />
                  <datalist id={list}>{status.projects?.map(id => <option key={id} value={id} />)}</datalist>
                  <button className="action" disabled={busy || !project || project === status.project} onClick={() => save(project)}>{t('Save', 'Zapisz', 'Guardar')}</button>
                </div>
                {status.project && <Row state={enabled ? 'done' : 'wait'} text={'Google Cloud MCP · ' + status.project}>
                  <button className="action" disabled={busy || project !== status.project} onClick={() => access(!enabled)}>
                    {enabled ? t('Disable', 'Wyłącz', 'Desactivar') : t('Enable for agents', 'Włącz dla agentów', 'Activar para agentes')}
                  </button>
                </Row>}
              </>}
            </>}
          </>}
          {busy && <Row state="now" text={t('Waiting for gcloud…', 'Czekam na gcloud…', 'Esperando a gcloud…')} />}
          {error && <pre role="alert">{error}</pre>}
          <div className="fields">
            <button className="action" disabled={busy} onClick={() => check()}>{t('Refresh', 'Odśwież', 'Actualizar')}</button>
            {status?.project && <button className="action" disabled={busy} onClick={() => save(null)}>{t('Disconnect project', 'Odłącz projekt', 'Desconectar proyecto')}</button>}
          </div>
        </IntegrationCard>
      </div>
    </article>
  );
}
