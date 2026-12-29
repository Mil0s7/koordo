import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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

/** Załączniki czekające na wysłanie: foldery i pliki, każdy z przyciskiem usuwania. */
export function Attached({ paths, files, problem, removePath, removeFile }: { paths: string[]; files: string[]; problem: string; removePath: (path: string) => void; removeFile: (path: string) => void }) {
  if (!paths.length && !files.length && !problem) return null;
  const remove = (onClick: () => void) => (
    <button className="remove" title={t('Remove', 'Usuń', 'Quitar')} aria-label={t('Remove attachment', 'Usuń załącznik', 'Quitar adjunto')} onClick={onClick}>
      ✕
    </button>
  );
  return (
    <div className="attached">
      {paths.map((path) => (
        <div key={path}>
          <span className="file" title={path}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1 4a1 1 0 0 1 1-1h4l2 2h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1z" /></svg>
            <span>{path.split(/[\\/]/).filter(Boolean).pop() || path}</span>
          </span>
          {remove(() => removePath(path))}
        </div>
      ))}
      {files.map((path) => (
        <div key={path}>
          <Attachment path={path} />
          {remove(() => removeFile(path))}
        </div>
      ))}
      {problem && <small>{problem}</small>}
    </div>
  );
}

/** Miniatura z pliku; kliknięcie pokazuje całość. Z `folder` to obraz agenta: ścieżka jest względem projektu, a `alt` to jego opis. */
export function Shot({ path, folder, alt }: { path: string; folder?: string; alt?: string }) {
  const [src, setSrc] = useState<string>();
  const full = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    let stale = false;
    setSrc(undefined);
    invoke<number[] | null>(folder ? 'project_image' : 'read_image', { path, ...(folder && { folder }) }).then((bytes) => {
      if (!bytes || stale) return;
      const mime = Object.keys(TYPES).find((type) => path.toLowerCase().replace(/jpeg$/, 'jpg').endsWith(`.${TYPES[type]}`));
      const reader = new FileReader();
      reader.onload = () => !stale && setSrc(reader.result as string);
      reader.readAsDataURL(new Blob([new Uint8Array(bytes)], { type: mime }));
    }, () => {});
    return () => {
      stale = true;
    };
  }, [path, folder]);
  const title = alt || t('Attached image', 'Załączony obraz', 'Imagen adjunta');
  if (!src) return <small className="filed">{t('image', 'obraz', 'imagen')}: {path}</small>;
  return (
    <>
      <button className="shot" title={t('Enlarge', 'Powiększ', 'Ampliar')} onClick={() => full.current!.showModal()}>
        <img src={src} alt={title} />
      </button>
      {/* poza akapitem odpowiedzi, w którym <dialog> nie może stać */}
      {createPortal(<dialog className="full" ref={full} onClick={() => full.current!.close()}>
        <img src={src} alt={title} />
      </dialog>, document.body)}
    </>
  );
}
