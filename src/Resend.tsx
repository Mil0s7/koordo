// Karta Resend w czacie: wklejasz klucz API i agenci tego projektu dostają narzędzia Resend.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Avatar } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';

export function Resend({ folder, close }: { folder: string; close: () => void }) {
  const [connected, setConnected] = useState<boolean>();
  const [key, setKey] = useState('');
  const [error, setError] = useState('');
  const card = useRef<HTMLElement>(null);

  useEffect(() => {
    invoke<{ connected: boolean }>('resend_status', { folder }).then((status) => setConnected(status.connected));
  }, [folder]);
  useLayoutEffect(() => {
    card.current?.scrollIntoView({ block: 'nearest' });
  }, [connected, error]);

  // pusty klucz rozłącza
  const save = (value: string | null) => {
    setError('');
    invoke('resend_save', { folder, key: value }).then(() => {
      setKey('');
      setConnected(value !== null);
      window.dispatchEvent(new Event('project-changed'));
      if (value !== null) window.dispatchEvent(new CustomEvent('resend-linked', { detail: { folder } }));
    }, (e) => setError(String(e)));
  };
  const open = () => invoke('open_url', { url: 'https://resend.com/api-keys' }).catch((e) => setError(String(e)));

  return (
    <article className="message" ref={card}>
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

          {connected ? (
            <Row state="done" text={t('Connected: agents can send e-mails', 'Połączono: agenci mogą wysyłać e-maile', 'Conectado: los agentes pueden enviar correos')}>
              <span className="after">
                <button className="action" onClick={() => save(null)}>
                  {t('Disconnect', 'Rozłącz', 'Desconectar')}
                </button>
              </span>
            </Row>
          ) : (
            connected === false && (
              <>
                <Row state={error ? 'failed' : 'wait'} text={t('Paste an API key. It stays on this computer.', 'Wklej klucz API. Zostaje na tym komputerze.', 'Pega una clave de API. Se queda en este equipo.')} />
                <div className="fields">
                  <input type="password" placeholder="re_…" aria-label={t('API key', 'Klucz API', 'Clave de API')} value={key} onChange={(e) => setKey(e.target.value)} />
                  <button className="action" onClick={open}>
                    {t('Get key', 'Weź klucz', 'Obtener clave')}
                  </button>
                  <button className="action" disabled={!key.trim()} onClick={() => save(key)}>
                    {t('Connect', 'Połącz', 'Conectar')}
                  </button>
                </div>
              </>
            )
          )}

          {error && <pre>{error}</pre>}
        </div>
      </div>
    </article>
  );
}
