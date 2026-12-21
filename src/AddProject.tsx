// Okno po kliknięciu „+”: nowy pusty projekt albo folder, który już jest na dysku.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { t } from './i18n.ts';
import { parentOf } from './state.ts';

/** `near`: folder otwartego projektu; nowy proponujemy obok niego. */
export function AddProject({ near, add, close }: { near?: string; add: (folder: string) => void; close: () => void }) {
  const [fresh, setFresh] = useState(false);
  const [name, setName] = useState('');
  const [parent, setParent] = useState(near ? parentOf(near) : '');
  const [error, setError] = useState('');
  useEffect(() => {
    // pierwszy projekt: nie ma obok czego, więc folder domowy
    if (!near) invoke<{ path: string }>('list_dirs', { path: '' }).then((home) => setParent((now) => now || home.path), () => {});
  }, []);

  const existing = async () => {
    const folder = await invoke<string | null>('pick_folder');
    // zamknięte okno wyboru wraca do pytania
    if (folder) (add(folder), close());
  };
  const place = async () => {
    const folder = await invoke<string | null>('pick_folder', { parent: true });
    if (folder) (setParent(folder), setError(''));
  };
  const create = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !parent) return;
    invoke<string>('project_create', { parent, name }).then((folder) => (add(folder), close()), (problem) => setError(String(problem)));
  };

  const title = fresh ? t('New project', 'Nowy projekt', 'Proyecto nuevo') : t('Add project', 'Dodaj projekt', 'Añadir proyecto');
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <form className="window add-project" role="dialog" aria-modal="true" aria-label={title} onSubmit={create} onKeyDown={(e) => e.key === 'Escape' && close()}>
        <h2>{title}</h2>
        {fresh ? (
          <>
            <label>
              {t('Name', 'Nazwa', 'Nombre')}
              <input autoFocus maxLength={60} value={name} placeholder={t('e.g. my-shop', 'np. moj-sklep', 'p. ej. mi-tienda')} onChange={(e) => (setName(e.target.value), setError(''))} />
            </label>
            <div className="place">
              <span>
                {t('Location', 'Miejsce', 'Ubicación')}
                <small title={parent}>{parent}</small>
              </span>
              <button type="button" onClick={place}>{t('Change', 'Zmień', 'Cambiar')}</button>
            </div>
            {error && <p className="error" role="alert">{error}</p>}
            <div className="buttons">
              <button type="button" onClick={() => (setFresh(false), setError(''))}>{t('Back', 'Wstecz', 'Atrás')}</button>
              <button className="primary" disabled={!name.trim() || !parent}>{t('Create', 'Utwórz', 'Crear')}</button>
            </div>
          </>
        ) : (
          <>
            <button type="button" className="option" autoFocus onClick={() => setFresh(true)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
              <span>
                <b>{t('New project', 'Nowy projekt', 'Proyecto nuevo')}</b>
                <small>{t('Koordo creates an empty folder', 'Koordo założy pusty folder', 'Koordo crea una carpeta vacía')}</small>
              </span>
            </button>
            <button type="button" className="option" onClick={existing}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
              <span>
                <b>{t('Existing project', 'Istniejący projekt', 'Proyecto existente')}</b>
                <small>{t('Pick a folder on this computer', 'Wybierz folder z tego komputera', 'Elige una carpeta de este equipo')}</small>
              </span>
            </button>
            <div className="buttons">
              <button type="button" onClick={close}>{t('Cancel', 'Anuluj', 'Cancelar')}</button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}
