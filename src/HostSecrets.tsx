// Wiersz na karcie Vercela i Netlify: prywatne zmienne z .env, których strona nie ma. Publiczne Koordo dopisuje samo.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { t } from './i18n.ts';
import { icons, SupabaseStep } from './SupabaseStep.tsx';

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
      <SupabaseStep pending icon={error ? icons.alert : icons.key} title={t('Secrets from .env', 'Sekrety z .env', 'Secretos de .env')} detail={`${t('Missing in', 'Brakuje w', 'Faltan en')} ${title}: ${names.join(', ')}`}>
        <button className="action" disabled={sending} onClick={send}>
          {t('Send', 'Wyślij', 'Enviar')}
        </button>
      </SupabaseStep>
      {error && <pre>{error}</pre>}
    </>
  );
}
