// Wiersz na karcie usługi: agenci tego projektu dostają jej serwer MCP po logowaniu przez Koordo (Vercel, GitLab).
import { invoke } from './invoke.ts';
import { useEffect, useState } from 'react';
import { SignInWait } from './Account.tsx';
import { t } from './i18n.ts';
import { KeyStep } from './KeyStep.tsx';
import { icons, SupabaseStep } from './SupabaseStep.tsx';

type Service = 'vercel' | 'gitlab';
const OFF: Record<Service, () => string> = {
  vercel: () => t('Let agents see deployments and logs (Vercel MCP)', 'Pozwól agentom widzieć wdrożenia i logi (Vercel MCP)', 'Deja que los agentes vean despliegues y registros (Vercel MCP)'),
  gitlab: () => t('Let agents see issues, merge requests and pipelines (GitLab MCP)', 'Pozwól agentom widzieć zgłoszenia, merge requesty i pipeline’y (GitLab MCP)', 'Deja que los agentes vean issues, merge requests y pipelines (GitLab MCP)'),
};
const ON: Record<Service, () => string> = {
  vercel: () => t('Agents see deployments and logs (Vercel MCP)', 'Agenci widzą wdrożenia i logi (Vercel MCP)', 'Los agentes ven despliegues y registros (Vercel MCP)'),
  gitlab: () => t('Agents see issues, merge requests and pipelines (GitLab MCP)', 'Agenci widzą zgłoszenia, merge requesty i pipeline’y (GitLab MCP)', 'Los agentes ven issues, merge requests y pipelines (GitLab MCP)'),
};

/** Osobne logowanie przez Koordo, bo token z CLI tych usług nie działa z ich serwerem MCP. */
export function McpLogin({ service, folder }: { service: Service; folder: string }) {
  const [state, setState] = useState<{ connected: boolean; loggedIn: boolean }>();
  const [busy, setBusy] = useState(false);
  // strona zgody, na którą czekamy
  const [page, setPage] = useState('');
  const [error, setError] = useState('');
  const read = () => invoke<{ connected: boolean; loggedIn: boolean }>('oauth_status', { service, folder }).then(setState, (e) => setError(String(e)));
  useEffect(() => void read(), [service, folder]);
  // zamknięta karta przestaje czekać na przeglądarkę
  useEffect(() => () => void invoke('oauth_login_cancel', { service }), [service]);
  const go = (action: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    action()
      .then(() => window.dispatchEvent(new Event('project-changed')))
      .catch((e) => setError(String(e)))
      .finally(() => { setBusy(false); setPage(''); void read(); });
  };
  const connect = () => go(async () => (state?.loggedIn ? invoke('oauth_connect', { service, folder }) : login()));
  const login = async () => {
    const url = await invoke<string>('oauth_login_start', { service });
    setPage(url);
    await invoke('open_url', { url });
    await invoke('oauth_login_wait', { service, folder });
  };
  if (!state) return null;
  return (
    <>
      {page ? (
        <SignInWait service={service} url={page} title={t('Approve agent access in your browser…', 'Zatwierdź dostęp agentów w przeglądarce…', 'Aprueba el acceso de los agentes en el navegador…')}
          detail={t('This is separate from signing in to your account. Lost the page? Open it again.', 'To osobna zgoda, inna niż logowanie na konto. Strona zniknęła? Otwórz ją ponownie.', 'Es un permiso aparte del inicio de sesión. ¿Perdiste la página? Ábrela de nuevo.')} />
      ) : state.connected ? (
        <>
          <SupabaseStep title={t('Agent access', 'Dostęp agentów', 'Acceso de agentes')} detail={ON[service]()}>
            <button className="action" disabled={busy} onClick={() => go(() => invoke('oauth_disconnect', { service, folder }))}>
              {t('Disconnect', 'Rozłącz', 'Desconectar')}
            </button>
          </SupabaseStep>
          <KeyStep service={service} title={`${service === 'vercel' ? 'Vercel' : 'GitLab'} MCP`} folder={folder} again={() => go(login)} />
        </>
      ) : (
        <SupabaseStep pending icon={error ? icons.alert : icons.bolt} title={t('Agent access', 'Dostęp agentów', 'Acceso de agentes')} detail={OFF[service]()}>
          <button className="action" disabled={busy} onClick={connect}>
            {t('Connect', 'Połącz', 'Conectar')}
          </button>
        </SupabaseStep>
      )}
      {error && <pre>{error}</pre>}
    </>
  );
}
