// Po aktualizacji: okno „Co nowego” z notatkami wydania z GitHuba, w języku programu.
import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import { lang, t } from './i18n.ts';
import { notesFor } from './state.ts';

const SEEN = 'seenVersion';

/** `returning`: program był już używany, więc brak zapisanej wersji znaczy aktualizację, a nie nową instalację. */
export function WhatsNew({ returning }: { returning: boolean }) {
  const [shown, setShown] = useState<{ version?: string; notes: string }>();
  const box = useRef<HTMLDialogElement>(null);
  const first = useRef(returning);

  useEffect(() => {
    const load = async (version?: string) => {
      const notes = notesFor(await invoke<string>('release_notes', { version }), lang);
      if (notes) setShown({ version, notes });
      return !!notes;
    };
    void getVersion().then(async (version) => {
      const seen = localStorage.getItem(SEEN);
      if (seen === version) return;
      // bez sieci albo przed dopisaniem listy zmian spróbujemy przy następnym starcie
      if ((seen || first.current) && !(await load(version).catch(() => false))) return;
      localStorage.setItem(SEEN, version);
    });
    // przycisk w ustawieniach: lista zmian najnowszego wydania
    const open = () => void load().catch((error) => console.error(error));
    window.addEventListener('whats-new', open);
    return () => window.removeEventListener('whats-new', open);
  }, []);

  useEffect(() => void (shown && box.current?.showModal()), [shown]);

  if (!shown) return null;
  return (
    <dialog className="whats-new" ref={box} onClose={() => setShown(undefined)}>
      <h3>
        {t('What’s new', 'Co nowego', 'Novedades')} {shown.version && `· Koordo ${shown.version}`}
      </h3>
      <div className="text">
        {/* odnośnik otworzyłby się zamiast aplikacji */}
        <Markdown components={{ a: ({ children }) => <span>{children}</span> }}>{shown.notes}</Markdown>
      </div>
      <button className="action" autoFocus onClick={() => box.current?.close()}>
        OK
      </button>
    </dialog>
  );
}
