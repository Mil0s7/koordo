// Wiersz na karcie Vercela i Netlify: prywatne zmienne z .env, których strona nie ma. Publiczne Koordo dopisuje samo.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { Row } from './Cloud.tsx';
import { t } from './i18n.ts';

export function HostSecrets({ host, title, folder }: { host: 'vercel' | 'netlify'; title: string; folder: string }) {
  const [names, setNames] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => void invoke<string[]>('host_secret_names', { host, folder }).then(setNames, () => {}), [host, folder]);
  if (!names.length) return null;
  const send = () => {
    setSending(true);
    setError('');
    invoke('host_send_secrets', { host, folder, names })
      .then(() => setNames([]), (e) => setError(String(e)))
      .finally(() => setSending(false));
  };
  return (
    <>
      <Row state={error ? 'failed' : 'wait'} text={t(`Secrets from .env missing in ${title}: ${names.join(', ')}`, `Sekrety z .env, których brakuje w ${title}: ${names.join(', ')}`, `Secretos de .env que faltan en ${title}: ${names.join(', ')}`)}>
        <button className="action" disabled={sending} onClick={send}>
          {t('Send as secrets', 'Wyślij jako sekrety', 'Enviar como secretos')}
        </button>
      </Row>
      {error && <pre>{error}</pre>}
    </>
  );
}
