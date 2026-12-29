// Wybór folderu projektu z przeglądarki: systemowe okno wyboru otworzyłoby się na komputerze, którego tu nie widać.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { t } from './i18n.ts';
import { useLayer } from './layers.ts';
import { Modal } from './Modal.tsx';

type Dirs = { path: string; parent: string | null; dirs: string[] };

export function FolderPick({ pick, close }: { pick: (path: string) => void; close: () => void }) {
  const [at, setAt] = useState('');
  const [list, setList] = useState<Dirs>();
  const [error, setError] = useState('');
  useLayer(close);
  useEffect(() => {
    invoke<Dirs>('list_dirs', { path: at }).then((got) => (setList(got), setError('')), (e) => setError(String(e)));
  }, [at]);
  const inside = (name: string) => `${list!.path.replace(/[\\/]$/, '')}${list!.path.includes('\\') ? '\\' : '/'}${name}`;
  return (
    <Modal close={close}>
      <div className="window folders" role="dialog" aria-modal="true" aria-label={t('Choose your project', 'Wybierz swój projekt', 'Elige tu proyecto')}>
        <h2>{t('Choose your project', 'Wybierz swój projekt', 'Elige tu proyecto')}</h2>
        <input key={list?.path} defaultValue={list?.path} aria-label={t('Folder path', 'Ścieżka folderu', 'Ruta de la carpeta')} onKeyDown={(e) => e.key === 'Enter' && setAt(e.currentTarget.value)} />
        {error && <p className="error">{error}</p>}
        <div className="list">
          {list?.parent && <button onClick={() => setAt(list.parent!)}>↑ ..</button>}
          {list?.dirs.map((name) => (
            <button key={name} onClick={() => setAt(inside(name))}>{name}</button>
          ))}
        </div>
        <button className="choose" disabled={!list} onClick={() => pick(list!.path)}>{t('Add this folder', 'Dodaj ten folder', 'Añadir esta carpeta')}</button>
      </div>
    </Modal>
  );
}
