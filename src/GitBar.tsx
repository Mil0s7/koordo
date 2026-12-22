// Pasek nad polem pisania. Projekt bez gita: pusty folder dostaje go sam, przy folderze z plikami pytamy.
// Zadanie, które nie przeszło sprawdzeń albo recenzji, zostaje na swojej gałęzi: tu scalasz je sam.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { t } from './i18n.ts';
import { missingPrograms } from './Install.tsx';

// zamknięty pasek nie wraca do końca sesji programu
const dismissed = new Set<string>();

export function GitBar({ folder, idle }: { folder: string; idle: boolean }) {
  const [task, setTask] = useState<[string, string] | null>(null);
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
  useEffect(() => {
    setTask(null);
    if (!idle) return;
    let stale = false;
    const read = () => void invoke<[string, string] | null>('task_branch', { folder }).then((found) => !stale && setTask(found), () => {});
    read();
    window.addEventListener('focus', read);
    return () => {
      stale = true;
      window.removeEventListener('focus', read);
    };
  }, [folder, idle]);
  if (task) {
    const [branch, base] = task;
    return (
      <div className="console">
        <div className="card gitbar">
          <span title={branch}>{t(`The last task is not merged into ${base} yet.`, `Ostatnie zadanie nie jest jeszcze scalone do ${base}.`, `La última tarea aún no está fusionada en ${base}.`)}</span>
          <button
            className="action"
            title={t('Commits the changes and merges them, even if the checks or the review did not pass', 'Zatwierdza zmiany i scala je, nawet jeśli sprawdzenia albo recenzja nie przeszły', 'Confirma los cambios y los fusiona, aunque las comprobaciones o la revisión no hayan pasado')}
            onClick={() => window.dispatchEvent(new CustomEvent('task-merge', { detail: { folder, branch } }))}
          >
            {t('Merge', 'Scal', 'Fusionar')}
          </button>
        </div>
      </div>
    );
  }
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
