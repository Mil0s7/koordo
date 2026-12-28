// Karta Resend, Stripe, 21st.dev i Neon w czacie: logowanie przez przeglądarkę i agenci tego projektu dostają narzędzia usługi.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { CardHeader, IntegrationCard } from './IntegrationCard.tsx';
import { Avatar, Web } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';
import { icons, SupabaseStep } from './SupabaseStep.tsx';

export type OAuthService = 'resend' | 'stripe' | 'magic' | 'neon';
const TITLES: Record<OAuthService, string> = { resend: 'Resend', stripe: 'Stripe', magic: '21st.dev', neon: 'Neon' };
const PANELS: Record<OAuthService, string> = { resend: 'https://resend.com/emails', stripe: 'https://dashboard.stripe.com', magic: 'https://21st.dev', neon: 'https://console.neon.tech' };

type Status = { connected: boolean; loggedIn: boolean; sender?: string | null; accountKey?: string | null };

function Account({ service, folder, status, connect, login }: { service: OAuthService; folder: string; status: Status; connect: () => void; login: () => void }) {
  // Resend nie podaje e-maila konta, więc poznaje się je po domenach
  const [name, setName] = useState('');
  const known = service === 'resend' && status.connected;
  useEffect(() => {
    if (!known) return;
    let stale = false;
    invoke<{ name: string }[]>('smtp_domains', { folder }).then((all) => !stale && setName(all.map((d) => d.name).join(', ')), () => {});
    return () => {
      stale = true;
    };
  }, [known, folder]);
  return (
    <SupabaseStep pending={!status.connected} icon={icons.person} title={t('Account', 'Konto', 'Cuenta')} detail={name || t('Signed in', 'Zalogowano', 'Sesión iniciada')}>
      <button className="action quiet" onClick={login}>
        {t('Another account', 'Inne konto', 'Otra cuenta')}
      </button>
      {!status.connected && (
        <button className="action" onClick={connect}>
          {t('Use this one', 'Użyj tego', 'Usar esta')}
        </button>
      )}
    </SupabaseStep>
  );
}

export function OAuthCard({ service, folder, mcpEnabled, close }: { service: OAuthService; folder: string; mcpEnabled: boolean; close: () => void }) {
  const title = TITLES[service];
  const [status, setStatus] = useState<Status>();
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState('');

  const read = async () => {
    try {
      // Starsze wersje aplikacji desktopowej zwracają logged_in.
      const result = await invoke<Status & { logged_in?: boolean }>(`${service}_status`, { folder });
      setStatus({ ...result, loggedIn: result.connected || (result.loggedIn ?? result.logged_in ?? false) });
    } catch (e) {
      setStatus(undefined);
      setError(String(e));
    }
  };
  useEffect(() => void read(), [service, folder]);
  // zamknięta karta przestaje czekać na przeglądarkę
  useEffect(() => () => void invoke('oauth_login_cancel', { service }), [service]);

  const linked = () => {
    window.dispatchEvent(new Event('project-changed'));
    window.dispatchEvent(new CustomEvent('oauth-linked', { detail: { folder, service, title } }));
  };
  const run = (action: () => Promise<unknown>, done?: () => void) => {
    setError('');
    action()
      .then(() => done?.())
      .catch((e) => setError(String(e)))
      .finally(async () => {
        await read();
        setWaiting(false);
      });
  };
  const login = () =>
    run(async () => {
      const url = await invoke<string>('oauth_login_start', { service });
      setWaiting(true);
      await invoke('open_url', { url });
      await invoke('oauth_login_wait', { service, folder });
    }, linked);

  return (
    <article className="message" data-card={service}>
      <Avatar name="koordo" color="" />
      <div className="body">
        <CardHeader />
        <IntegrationCard className="supabase-card">
          <div className="title">
            <Mark service={service} />
            {title}
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>

          {service === 'stripe' && status && (
            <p className="gcloud-warning">{t('Agents can do whatever you allow on the Stripe page. Choose a sandbox there, not live mode. Signing in again disconnects your other projects.', 'Agenci mogą zrobić wszystko, na co pozwolisz na stronie Stripe. Wybierz tam piaskownicę (sandbox), nie tryb live. Ponowne logowanie odłącza Twoje inne projekty.', 'Los agentes pueden hacer todo lo que permitas en la página de Stripe. Elige allí un entorno de prueba (sandbox), no el modo live. Volver a iniciar sesión desconecta tus otros proyectos.')}</p>
          )}

          {!status && error ? (
            <SupabaseStep pending icon={icons.alert} title={t('Account', 'Konto', 'Cuenta')} detail={t('Could not check the account', 'Nie udało się sprawdzić konta', 'No se pudo comprobar la cuenta')}>
              <button className="action" onClick={() => { setError(''); void read(); }}>
                {t('Try again', 'Ponów', 'Reintentar')}
              </button>
            </SupabaseStep>
          ) : !status ? (
            <Row state="now" text={t('Checking sign-in…', 'Sprawdzam logowanie…', 'Comprobando la sesión…')} />
          ) : waiting ? (
            <Row state="now" text={t('Finish signing in in your browser…', 'Dokończ logowanie w przeglądarce…', 'Termina de iniciar sesión en el navegador…')} />
          ) : status.loggedIn ? (
            <>
              <Account key={status.accountKey} service={service} folder={folder} status={status} connect={() => run(() => invoke('oauth_connect', { service, folder }), linked)} login={login} />
              {status.connected && <>
                <SupabaseStep title={t('Project', 'Projekt', 'Proyecto')} detail={status.sender ? `${t('Sender', 'Nadawca', 'Remitente')}: ${status.sender}` : t('Connected', 'Połączony', 'Conectado')}>
                  <Web url={PANELS[service]} />
                  <button className="action" onClick={() => run(() => invoke('oauth_disconnect', { service, folder }), () => window.dispatchEvent(new Event('project-changed')))}>
                    {t('Disconnect', 'Rozłącz', 'Desconectar')}
                  </button>
                </SupabaseStep>
                <SupabaseStep pending={!mcpEnabled} icon={icons.bolt} title={t('Agent access', 'Dostęp agentów', 'Acceso de agentes')}
                  detail={mcpEnabled ? `${title} MCP` : `${title} MCP: ${t('off', 'wyłączone', 'desactivado')}`} />
              </>}
            </>
          ) : (
            <SupabaseStep pending icon={error ? icons.alert : icons.person} title={t('Account', 'Konto', 'Cuenta')}
              detail={error ? t('Sign-in failed', 'Logowanie nie wyszło', 'No se pudo iniciar sesión') : t('Not signed in', 'Nie zalogowano', 'Sin iniciar sesión')}>
              <button className="action" onClick={login}>
                {t('Sign in', 'Zaloguj', 'Iniciar sesión')}
              </button>
            </SupabaseStep>
          )}

          {error && <pre>{error}</pre>}
        </IntegrationCard>
      </div>
    </article>
  );
}
