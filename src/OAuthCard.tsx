// Karta Resend, Stripe, 21st.dev, Neon i Mintlify w czacie: logowanie przez przeglądarkę i agenci tego projektu dostają narzędzia usługi.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { IntegrationCard } from './IntegrationCard.tsx';
import { AccountRow } from './Account.tsx';
import { Avatar, Web } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';

export type OAuthService = 'resend' | 'stripe' | 'magic' | 'neon' | 'mintlify';
const TITLES: Record<OAuthService, string> = { resend: 'Resend', stripe: 'Stripe', magic: '21st.dev', neon: 'Neon', mintlify: 'Mintlify' };
const PANELS: Record<OAuthService, string> = { resend: 'https://resend.com/emails', stripe: 'https://dashboard.stripe.com', magic: 'https://21st.dev', neon: 'https://console.neon.tech', mintlify: 'https://app.mintlify.com' };
// rejestracja w przeglądarce; bez wpisu karta ma samo „Zaloguj”
const SIGNUP: Partial<Record<OAuthService, string>> = { mintlify: 'https://app.mintlify.com/signup' };

type Status = { connected: boolean; loggedIn: boolean; sender?: string | null; accountKey?: string | null };

function Account({ status, connect, login }: { status: Status; connect: () => void; login: () => void }) {
  const key = status.accountKey ? `resend.email.${status.accountKey}` : null;
  const email = key ? localStorage.getItem(key) : null;
  return (
    <>
      <AccountRow name={email} chosen={status.connected} use={connect} other={login} />
      <Row state="done" text={t('Connected via OAuth', 'Połączenie przez OAuth', 'Conexión mediante OAuth')} />
    </>
  );
}

export function OAuthCard({ service, folder, mcpEnabled, close }: { service: OAuthService; folder: string; mcpEnabled: boolean; close: () => void }) {
  const title = TITLES[service];
  const [status, setStatus] = useState<Status>();
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const signup = SIGNUP[service];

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
        <header>
          <strong>koordo</strong>
        </header>
        <IntegrationCard>
          <div className="title">
            <Mark service={service} />
            {title}
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>

          {!status && error ? (
            <Row state="failed" text={`${t('Could not load', 'Nie udało się wczytać', 'No se pudo cargar')} ${title}`}>
              <button className="action" onClick={() => { setError(''); void read(); }}>
                {t('Try again', 'Spróbuj ponownie', 'Reintentar')}
              </button>
            </Row>
          ) : !status ? (
            <Row state="now" text={t('Checking sign-in…', 'Sprawdzam logowanie…', 'Comprobando la sesión…')} />
          ) : waiting ? (
            <Row state="now" text={t('Finish signing in in your browser…', 'Dokończ logowanie w przeglądarce…', 'Termina de iniciar sesión en el navegador…')} />
          ) : status.loggedIn ? (
            <>
              <Account key={status.accountKey} status={status} connect={() => run(() => invoke('oauth_connect', { service, folder }), linked)} login={login} />
              {status.connected && (
                <Row state="done" text={status.sender
                  ? `${t('Sender', 'Nadawca', 'Remitente')}: ${status.sender}`
                  : t('Project connected', 'Projekt połączony', 'Proyecto conectado')}>
                  <span className="after">
                    <Web url={PANELS[service]} />
                    <button className="action" onClick={() => run(() => invoke('oauth_disconnect', { service, folder }), () => window.dispatchEvent(new Event('project-changed')))}>
                      {t('Disconnect', 'Rozłącz', 'Desconectar')}
                    </button>
                  </span>
                </Row>
              )}
              {status.connected && (
                <Row state={mcpEnabled ? 'done' : 'wait'} text={mcpEnabled
                  ? `${title} MCP: ${t('on', 'włączone', 'activado')}`
                  : `${title} MCP: ${t('off', 'wyłączone', 'desactivado')}`} />
              )}
            </>
          ) : (
            <Row state={error ? 'failed' : 'wait'} text={creating
              ? t('Finish creating the account and its first project in your browser, then sign in here', 'Dokończ zakładanie konta i pierwszego projektu w przeglądarce, potem zaloguj się tutaj', 'Termina de crear la cuenta y su primer proyecto en el navegador y luego inicia sesión aquí')
              : t('Sign in to your account', 'Zaloguj się na swoje konto', 'Inicia sesión en tu cuenta')}>
              {signup && (
                <button className="action" onClick={() => run(() => invoke('open_url', { url: signup }), () => setCreating(true))}>
                  {t('Create account', 'Załóż konto', 'Crear cuenta')}
                </button>
              )}
              <button className="action" onClick={login}>
                {t('Sign in', 'Zaloguj', 'Iniciar sesión')}
              </button>
            </Row>
          )}

          {service === 'stripe' && status && (
            <Row state="wait" text={t('Agents can do whatever you allow on the Stripe page. Choose a sandbox there, not live mode. Signing in again disconnects your other projects.', 'Agenci mogą zrobić wszystko, na co pozwolisz na stronie Stripe. Wybierz tam piaskownicę (sandbox), nie tryb live. Ponowne logowanie odłącza Twoje inne projekty.', 'Los agentes pueden hacer todo lo que permitas en la página de Stripe. Elige allí un entorno de prueba (sandbox), no el modo live. Volver a iniciar sesión desconecta tus otros proyectos.')} />
          )}

          {service === 'mintlify' && status?.connected && (
            <Row state="wait" text={t('Agents can publish your docs. To always require a pull request, turn off “Push directly to your deploy branch” in Mintlify (not available when Mintlify hosts the repository).', 'Agenci mogą publikować dokumentację. Żeby zawsze wymagać pull requesta, wyłącz w Mintlify „Push directly to your deploy branch” (niedostępne, gdy repozytorium trzyma Mintlify).', 'Los agentes pueden publicar tu documentación. Para exigir siempre un pull request, desactiva «Push directly to your deploy branch» en Mintlify (no disponible si Mintlify aloja el repositorio).')}>
              <Web url="https://app.mintlify.com/products/mcp" />
            </Row>
          )}

          {error && <pre>{error}</pre>}
        </IntegrationCard>
      </div>
    </article>
  );
}
