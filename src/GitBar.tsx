// Projekt bez gita: pusty folder dostaje go sam, przy folderze z plikami pytamy paskiem nad polem pisania.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { t } from './i18n.ts';
import { missingPrograms } from './Install.tsx';

// zamknięty pasek nie wraca do końca sesji programu
const dismissed = new Set<string>();

export function GitBar({ folder }: { folder: string }) {
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let stale = false;
    // bez zainstalowanego gita nie ma czego włączać; o instalację prosi karta w czacie
    Promise.all([invoke<boolean>('git_prepare', { folder, create: false }), missingPrograms()]).then(
      ([ready, missing]) => !stale && setShow(!ready && !missing.includes('git') && !dismissed.has(folder)),
      () => {},
    );
    return () => {
      stale = true;
    };
  }, [folder]);
  if (!show) return null;
  return (
    <div className="console">
      <div className="card gitbar">
        <span>{error || t('This project has no git, so there are no branches.', 'Ten projekt nie ma gita, więc nie ma też branchy.', 'Este proyecto no tiene git, así que no hay ramas.')}</span>
        <button className="action" onClick={() => invoke('git_prepare', { folder, create: true }).then(() => setShow(false), (e) => setError(String(e)))}>
          {t('Enable git', 'Włącz git', 'Activar git')}
        </button>
        <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={() => (dismissed.add(folder), setShow(false))}>
          ✕
        </button>
      </div>
    </div>
  );
}
