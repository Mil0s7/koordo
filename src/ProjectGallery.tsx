import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from './i18n.ts';
import { chatTitle, type Project, type Post } from './state.ts';
import { projectImages, type ProjectImage } from './state/gallery.ts';

type Props = { chats: Project[]; showPost: (folder: string, post: Post) => void };
const filename = (image: ProjectImage) => image.path.split(/[\\/]/).pop()!;
const keyOf = (image: ProjectImage) => JSON.stringify([image.folder, image.path, image.post.created, image.post.time]);
const unavailable = () => t('Image unavailable', 'Obraz niedostępny', 'Imagen no disponible');

async function load({ folder, path }: ProjectImage) {
  const bytes = await invoke<number[] | null>('project_image', { folder, path });
  if (!bytes) throw Error(unavailable());
  const type = 'image/' + path.split('.').pop()!.toLowerCase().replace(/^jpg$/, 'jpeg');
  return new Blob([new Uint8Array(bytes)], { type });
}

// Keep only a small preview in the grid, even for large source files.
function Thumbnail({ image, open }: { image: ProjectImage; open: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  const [src, setSrc] = useState<string | null>();
  useEffect(() => {
    let stale = false;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      load(image).then(async blob => {
        if (stale) return;
        const bitmap = await createImageBitmap(blob);
        try {
          if (stale) return;
          const canvas = document.createElement('canvas');
          const scale = Math.min(1, 320 / Math.max(bitmap.width, bitmap.height));
          canvas.width = Math.max(1, Math.round(bitmap.width * scale));
          canvas.height = Math.max(1, Math.round(bitmap.height * scale));
          canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          setSrc(canvas.toDataURL('image/webp'));
        } finally { bitmap.close(); }
      }).catch(() => { if (!stale) setSrc(null); });
    });
    observer.observe(button.current!);
    return () => { stale = true; observer.disconnect(); };
  }, [image.folder, image.path]);
  const name = image.alt || filename(image);
  return (
    <button ref={button} onClick={open} aria-haspopup="dialog" title={name} aria-label={name}>
      {src ? <img alt="" src={src} /> : src === null ? <small>{unavailable()}</small> : null}
    </button>
  );
}

function Picture({ image }: { image: ProjectImage }) {
  const [src, setSrc] = useState<string | null>();
  const [notice, setNotice] = useState('');
  const photo = useRef<HTMLImageElement>(null);
  useEffect(() => {
    let stale = false;
    const reader = new FileReader();
    reader.onload = () => setSrc(reader.result as string);
    reader.onerror = () => setSrc(null);
    load(image).then(blob => { if (!stale) reader.readAsDataURL(blob); }, () => { if (!stale) setSrc(null); });
    return () => { stale = true; reader.abort(); };
  }, [image.folder, image.path]);
  const copy = async () => {
    try {
      const img = photo.current!;
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.getContext('2d')!.drawImage(img, 0, 0);
      const png = new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject()));
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      setNotice(t('Copied', 'Skopiowano', 'Copiado'));
    } catch { setNotice(t('Copy failed', 'Nie udało się skopiować', 'No se pudo copiar')); }
  };
  return <>
    <div className="picture-stage">
      {src ? <img ref={photo} src={src} alt={image.alt || filename(image)} onError={() => setSrc(null)} />
        : <span role="status">{src === null ? unavailable() : t('Loading…', 'Wczytywanie…', 'Cargando…')}</span>}
    </div>
    {src && <div className="picture-actions">
      <small role="status">{notice}</small>
      <button onClick={copy}>{t('Copy image', 'Kopiuj obraz', 'Copiar imagen')}</button>
      <a href={src} download={filename(image)}>{t('Download', 'Pobierz', 'Descargar')}</a>
    </div>}
  </>;
}

export function ProjectGallery({ chats, showPost }: Props) {
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const titles = new Map(chats.map(chat => [chat.config.folder, chatTitle(chat)]));
  const all = projectImages(chats, chats[0].config.folder);
  const current = titles.has(filter) ? filter : '';
  const images = current ? all.filter(image => image.folder === current) : all;
  const index = images.findIndex(image => keyOf(image) === selected);
  const image = images[index];
  const move = (offset: number) => setSelected(keyOf(images[(index + offset + images.length) % images.length]));
  useEffect(() => {
    if (image && !dialog.current?.open) dialog.current?.showModal();
  }, [image]);
  return (
    <div className="project-images">
      {chats.length > 1 && <select aria-label={t('Chat', 'Rozmowa', 'Chat')} value={current} onChange={e => setFilter(e.target.value)}>
        <option value="">{t('All chats', 'Wszystkie rozmowy', 'Todos los chats')}</option>
        {chats.map(chat => <option key={chat.config.folder} value={chat.config.folder}>{chatTitle(chat)}</option>)}
      </select>}
      {!images.length ? <div className="images-empty">
        <svg viewBox="0 0 32 32" width="32" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <rect x="3" y="5" width="26" height="22" rx="4" /><circle cx="21" cy="12" r="2.5" />
          <path d="M3 22l8-8 12 13M19 23l5-5 5 5" />
        </svg>
        <strong>{t('No images yet', 'Brak obrazów', 'Sin imágenes')}</strong>
        <span>{t('Images shared by agents in chat will appear here.', 'Tutaj pojawią się obrazy z odpowiedzi agentów.', 'Aquí aparecerán las imágenes de las respuestas de los agentes.')}</span>
      </div> : <div className="images-grid">
        {images.map(item => <Thumbnail key={keyOf(item)} image={item} open={() => setSelected(keyOf(item))} />)}
      </div>}
      {image && createPortal(
        <dialog ref={dialog} className="picture-view" aria-label={filename(image)} onClose={() => setSelected('')}
          onClick={e => { if (e.target === e.currentTarget) dialog.current?.close(); }}
          onKeyDown={e => {
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.preventDefault();
              move(e.key === 'ArrowLeft' ? -1 : 1);
            }
          }}>
          <div className="picture-bar">
            <div><strong>{filename(image)}</strong><small>{image.post.author} · {titles.get(image.folder)}</small></div>
            {images.length > 1 && <>
              <button aria-label={t('Previous image', 'Poprzedni obraz', 'Imagen anterior')} onClick={() => move(-1)}>‹</button>
              <small>{index + 1} / {images.length}</small>
              <button aria-label={t('Next image', 'Następny obraz', 'Imagen siguiente')} onClick={() => move(1)}>›</button>
            </>}
            <button aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={() => dialog.current?.close()}>✕</button>
          </div>
          <Picture key={selected} image={image} />
          <button className="picture-source" onClick={() => {
            dialog.current?.close();
            setSelected('');
            showPost(image.folder, image.post);
          }}>{t('Go to message', 'Przejdź do wiadomości', 'Ir al mensaje')}</button>
        </dialog>, document.body)}
    </div>
  );
}
