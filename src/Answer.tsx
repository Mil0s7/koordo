import { listen } from '@tauri-apps/api/event';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { pastedPaths, withPaths } from './chatPaths.ts';
import { dropPaths, hasFiles, onCard } from './drop.ts';
import { t } from './i18n.ts';
import { Attached, isImage, saveImage } from './Shots.tsx';
import type { Note } from './state.ts';
import { web } from './web.ts';

const Tick = () => <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" /></svg>;

/** Pytanie agenta jako karta w stylu kroków: odpowiedzi to wiersze, a ostatni jest na własną. `title` pokazuje też samo pytanie i wybraną odpowiedź. */
export function Answer({ note, answer, folder, title }: { note: Note; answer: (note: Note, text: string, files?: string[]) => boolean; folder: string; title?: boolean }) {
  const [own, setOwn] = useState('');
  const [paths, setPaths] = useState<string[]>([]);
  const [files, setFiles] = useState<string[]>([]);
  const [problem, setProblem] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const mine = useRef(false);
  const addPaths = (...added: string[]) => (setProblem(''), setPaths((old) => [...new Set([...old, ...added])]));
  const failed = (error: unknown) => setProblem(String(error));
  useEffect(() => {
    if (web || note.answer) return;
    const unlisten = listen<string>('path-dropped', (e) => {
      if (mine.current) addPaths(e.payload);
    });
    return () => void unlisten.then((stop) => stop());
  }, [note.answer]);
  const attach = (list: FileList, paste = false) => {
    if (web) return setProblem(t('Send attachments on the computer.', 'Załączniki wyślij na komputerze.', 'Envía los adjuntos desde el equipo.'));
    // folder skopiowany w Eksploratorze nie ma w schowku ścieżki
    setProblem(paste && !Array.from(list).some(isImage) ? t('Drag it here or paste its path.', 'Przeciągnij to tutaj albo wklej ścieżkę.', 'Arrástralo aquí o pega su ruta.') : '');
    for (const file of Array.from(list).filter(isImage)) saveImage(folder, file).then((path) => setFiles((old) => [...old, path]), failed);
    input.current?.focus();
  };
  const drop = (e: React.DragEvent) => {
    if (!hasFiles(e.dataTransfer)) return;
    e.preventDefault();
    // inaczej to samo dostałoby też pole czatu pod spodem
    e.stopPropagation();
    const list = e.dataTransfer.files;
    if (!web && (!list.length || Array.from(list).some((file) => !isImage(file)))) {
      // ścieżki przychodzą po chwili jako zdarzenia
      mine.current = onCard.current = true;
      setTimeout(() => (mine.current = onCard.current = false), 1500);
      dropPaths(list, true);
    }
    attach(list);
  };
  const submit = () => {
    const text = withPaths(own, paths);
    if (text || files.length) answer(note, text || t('See the attachment', 'Zobacz załącznik', 'Mira el adjunto'), files);
  };
  const done = () => input.current?.focus();
  // pole rośnie z tekstem, a czat przewija się za nim
  useLayoutEffect(() => {
    const box = input.current;
    if (!box) return;
    box.style.height = 'auto';
    box.style.height = `${box.scrollHeight}px`;
    if (own || paths.length || files.length) box.parentElement!.scrollIntoView({ block: 'nearest' });
  }, [own, paths, files]);
  // na #decyzje pytanie i odpowiedź widać obok
  if (note.answer && !title) return null;
  return (
    <div className="card question" role="group" aria-label={note.text} onDrop={note.answer ? undefined : drop}>
      {title && <strong><i aria-hidden="true">?</i><span>{note.text.replace(/`|\*\*/g, '')}</span></strong>}
      {note.answer ? (
        <div className="choice picked"><i><Tick /></i><span>{note.answer}</span></div>
      ) : (
        <>
          {/* z załącznikiem opcja trafia do pola, żeby wysłać je razem */}
          {note.options?.map((option) => (
            <button key={option} className="choice" onClick={() => (paths.length || files.length ? (setOwn(option), done()) : answer(note, option))}>
              <i><Tick /></i>
              <span>{option}</span>
            </button>
          ))}
          <Attached paths={paths} files={files} problem={problem} removePath={(path) => setPaths((old) => old.filter((x) => x !== path))} removeFile={(path) => setFiles((old) => old.filter((x) => x !== path))} />
          <div className="choice own">
            <i><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 13l.7-3L10.5 3.2l2.3 2.3L6 12.3z" /></svg></i>
            <textarea
              rows={1}
              ref={input}
              aria-label={t('Your own answer', 'Własna odpowiedź', 'Tu propia respuesta')}
              placeholder={t('Your own answer + Enter', 'Własna odpowiedź + Enter', 'Tu propia respuesta + Enter')}
              value={own}
              onChange={(e) => setOwn(e.target.value)}
              onFocus={() => (onCard.drop = drop)}
              onPaste={(e) => {
                const text = e.clipboardData.getData('text/plain');
                const added = pastedPaths(text);
                if (added.length || (!text && e.clipboardData.files.length)) e.preventDefault();
                if (added.length) addPaths(...added);
                else if (!text && e.clipboardData.files.length) attach(e.clipboardData.files, true);
              }}
              onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && (e.preventDefault(), submit())}
            />
          </div>
        </>
      )}
    </div>
  );
}
