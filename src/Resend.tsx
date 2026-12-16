// Karta Resend w czacie: logowanie przez przeglądarkę i agenci tego projektu dostają narzędzia Resend.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { IntegrationCard } from './IntegrationCard.tsx';
import { AccountRow } from './Account.tsx';
import { Avatar, Web } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';

type Status = { connected: boolean; loggedIn: boolean; sender?: string | null; accountKey?: string | null };

function ResendAccount({ status, connect, login }: { status: Status; connect: () => void; login: () => void }) {
  const key = status.accountKey ? `resend.email.${status.accountKey}` : null;
  const email = key ? localStorage.getItem(key) : null;
  return (
    <>
      <AccountRow name={email} chosen={status.connected} use={connect} other={login} />
      <Row state="done" text={t('Connected via OAuth', 'Połączenie przez OAuth', 'Conexión mediante OAuth')} />
    </>
  );
}

export function Resend({ folder, mcpEnabled, close }: { folder: string; mcpEnabled: boolean; close: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState('');

  const read = async () => {
    try {
      // Starsze wersje aplikacji desktopowej zwracają logged_in.
      const result = await invoke<Status & { logged_in?: boolean }>('resend_status', { folder });
      setStatus({ ...result, loggedIn: result.connected || (result.loggedIn ?? result.logged_in ?? false) });
    } catch (e) {
      setStatus(undefined);
      setError(String(e));
    }
  };
  useEffect(() => void read(), [folder]);
  // zamknięta karta przestaje czekać na przeglądarkę
  useEffect(() => () => void invoke('resend_login_cancel'), []);

  const linked = () => {
    window.dispatchEvent(new Event('project-changed'));
    window.dispatchEvent(new CustomEvent('resend-linked', { detail: { folder } }));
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
      const url = await invoke<string>('resend_login_start');
      setWaiting(true);
      await invoke('open_url', { url });
      await invoke('resend_login_wait', { folder });
    }, linked);

  return (
    <article className="message" data-card="resend">
      <Avatar name="koordo" color="" />
      <div className="body">
        <header>
          <strong>koordo</strong>
        </header>
        <IntegrationCard>
          <div className="title">
            <Mark service="resend" />
            Resend
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>

          {!status && error ? (
            <Row state="failed" text={t('Could not load Resend', 'Nie udało się wczytać Resend', 'No se pudo cargar Resend')}>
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
              <ResendAccount key={status.accountKey} status={status} connect={() => run(() => invoke('resend_connect', { folder }), linked)} login={login} />
              {status.connected && (
                <Row state="done" text={status.sender
                  ? `${t('Sender', 'Nadawca', 'Remitente')}: ${status.sender}`
                  : t('Project connected', 'Projekt połączony', 'Proyecto conectado')}>
                  <span className="after">
                    <Web url="https://resend.com/emails" />
                    <button className="action" onClick={() => run(() => invoke('resend_disconnect', { folder }), () => window.dispatchEvent(new Event('project-changed')))}>
                      {t('Disconnect', 'Rozłącz', 'Desconectar')}
                    </button>
                  </span>
                </Row>
              )}
              {status.connected && (
                <Row state={mcpEnabled ? 'done' : 'wait'} text={mcpEnabled
                  ? t('Resend MCP enabled', 'MCP Resend włączone', 'MCP de Resend activado')
                  : t('Resend MCP disabled', 'MCP Resend wyłączone', 'MCP de Resend desactivado')} />
              )}
            </>
          ) : (
            <Row state={error ? 'failed' : 'wait'} text={t('Sign in to your account', 'Zaloguj się na swoje konto', 'Inicia sesión en tu cuenta')}>
              <button className="action" onClick={login}>
                {t('Sign in', 'Zaloguj', 'Iniciar sesión')}
              </button>
            </Row>
          )}

          {error && <pre>{error}</pre>}
        </IntegrationCard>
      </div>
    </article>
  );
}
