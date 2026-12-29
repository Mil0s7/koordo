import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { t } from './i18n.ts';
import { isShot } from './state.ts';

const TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };

export const isImage = (file: File) => file.type in TYPES;

/** Zapisuje obraz w folderze projektu i zwraca ścieżkę, którą przeczyta agent. */
export const saveImage = async (folder: string, file: File) =>
  invoke<string>('save_image', { folder, ext: TYPES[file.type], bytes: Array.from(new Uint8Array(await file.arrayBuffer())) });

/** Załącznik wiadomości: miniatura obrazu albo nazwa pliku. */
export const Attachment = ({ path }: { path: string }) =>
  isShot(path) ? <Shot path={path} /> : (
    <span className="file" title={path}>
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9 1.5H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-8zM9 1.5v4h4" /></svg>
      <span>{path.split(/[\\/]/).pop()!.replace(/^\d+-/, '')}</span>
    </span>
  );

/** Miniatura z pliku; kliknięcie pokazuje całość. */
function Shot({ path }: { path: string }) {
  const [src, setSrc] = useState<string>();
  const full = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    invoke<number[] | null>('read_image', { path }).then((bytes) => {
      if (!bytes) return;
      const mime = Object.keys(TYPES).find((type) => path.endsWith(`.${TYPES[type]}`));
      const reader = new FileReader();
      reader.onload = () => setSrc(reader.result as string);
      reader.readAsDataURL(new Blob([new Uint8Array(bytes)], { type: mime }));
    });
  }, [path]);
  if (!src) return <small className="filed">{t('image', 'obraz', 'imagen')}: {path}</small>;
  return (
    <>
      <button className="shot" title={t('Enlarge', 'Powiększ', 'Ampliar')} onClick={() => full.current!.showModal()}>
        <img src={src} alt={t('Attached image', 'Załączony obraz', 'Imagen adjunta')} />
      </button>
      <dialog className="full" ref={full} onClick={() => full.current!.close()}>
        <img src={src} alt={t('Attached image', 'Załączony obraz', 'Imagen adjunta')} />
      </dialog>
    </>
  );
}
