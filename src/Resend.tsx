// Karta Resend w czacie: logowanie przez przeglądarkę i agenci tego projektu dostają narzędzia Resend.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AccountRow } from './Account.tsx';
import { Avatar } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';

type Status = { connected: boolean; loggedIn: boolean };

export function Resend({ folder, close }: { folder: string; close: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState('');
  const card = useRef<HTMLElement>(null);

  const read = () => invoke<Status>('resend_status', { folder }).then(setStatus);
  useEffect(() => void read(), [folder]);
  // zamknięta karta przestaje czekać na przeglądarkę
  useEffect(() => () => void invoke('resend_login_cancel'), []);
  useLayoutEffect(() => {
    card.current?.scrollIntoView({ block: 'nearest' });
  }, [status, waiting, error]);

  const linked = () => {
    window.dispatchEvent(new Event('project-changed'));
    window.dispatchEvent(new CustomEvent('resend-linked', { detail: { folder } }));
  };
  const run = (action: () => Promise<unknown>, done?: () => void) => {
    setError('');
    action()
      .then(() => done?.())
      .catch((e) => setError(String(e)))
      .finally(() => (setWaiting(false), read()));
  };
  const login = () =>
    run(async () => {
      const url = await invoke<string>('resend_login_start');
      setWaiting(true);
      await invoke('open_url', { url });
      await invoke('resend_login_wait', { folder });
    }, linked);

  return (
    <article className="message" data-card="resend" ref={card}>
      <Avatar name="koordo" color="" />
      <div className="body">
        <header>
          <strong>koordo</strong>
        </header>
        <div className="card cloud">
          <div className="title">
            <Mark service="resend" />
            Resend
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>

          {!status ? (
            <Row state="now" text={t('Checking sign-in…', 'Sprawdzam logowanie…', 'Comprobando la sesión…')} />
          ) : waiting ? (
            <Row state="now" text={t('Finish signing in in your browser…', 'Dokończ logowanie w przeglądarce…', 'Termina de iniciar sesión en el navegador…')} />
          ) : status.connected ? (
            <>
              <Row state={error ? 'failed' : 'done'} text={t('Connected: agents can send e-mails', 'Połączono: agenci mogą wysyłać e-maile', 'Conectado: los agentes pueden enviar correos')} />
              <div className="fields">
                <button className="action" onClick={login}>
                  {t('Another account', 'Inne konto', 'Otra cuenta')}
                </button>
                <button className="action" onClick={() => run(() => invoke('resend_disconnect', { folder }), () => window.dispatchEvent(new Event('project-changed')))}>
                  {t('Disconnect', 'Rozłącz', 'Desconectar')}
                </button>
              </div>
            </>
          ) : status.loggedIn ? (
            <AccountRow failed={!!error} chosen={false} use={() => run(() => invoke('resend_connect', { folder }), linked)} other={login} />
          ) : (
            <Row state={error ? 'failed' : 'wait'} text={t('Sign in to your account', 'Zaloguj się na swoje konto', 'Inicia sesión en tu cuenta')}>
              <button className="action" onClick={login}>
                {t('Sign in', 'Zaloguj', 'Iniciar sesión')}
              </button>
            </Row>
          )}

          {error && <pre>{error}</pre>}
        </div>
      </div>
    </article>
  );
}
