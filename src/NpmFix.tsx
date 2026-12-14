// Gdy npm odmawia instalacji paczek spoza rejestru, zgoda na to jest Twoja i tylko dla tego projektu.
import { invoke } from '@tauri-apps/api/core';
import { useState } from 'react';
import { t } from './i18n.ts';

export function NpmFix({ folder, log, retry }: { folder: string; log: string; retry: () => void }) {
  const [error, setError] = useState('');
  const setting = /EALLOWREMOTE/.test(log) ? 'allow-remote' : /EALLOWGIT/.test(log) ? 'allow-git' : null;
  if (!setting) return null;
  const what = log.match(/Refusing to fetch "([^"]+)"/)?.[1];
  const allow = () =>
    invoke('npm_allow', { folder, setting }).then(retry, (e) => setError(String(e)));
  return (
    <div className="fix">
      <p>
        {t('Your npm blocks packages from outside the npm registry', 'Twój npm blokuje paczki spoza rejestru npm', 'Tu npm bloquea paquetes de fuera del registro npm')}
        {what && <> (<code>{what}</code>)</>}.{' '}
        {t(`Allow them in this project only? This adds ${setting}=all to its .npmrc.`, `Zezwolić na nie tylko w tym projekcie? Dopisze ${setting}=all do jego .npmrc.`, `¿Permitirlos solo en este proyecto? Esto añade ${setting}=all a su .npmrc.`)}
      </p>
      <button className="action" onClick={allow}>
        {t('Allow in this project and retry', 'Zezwól w tym projekcie i ponów', 'Permitir en este proyecto y reintentar')}
      </button>
      {error && <pre>{error}</pre>}
    </div>
  );
}
