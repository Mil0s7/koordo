import { useRef } from 'react';
import { t } from './i18n.ts';
import { Confirm } from './Modal.tsx';

/** Kosz przy „ogólny” i okno, które pyta przed usunięciem wiadomości. `paused`: razem z nimi przepada przerwana praca. */
export function ClearChat({ paused, clear }: { paused: boolean; clear: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        className="wipe"
        title={t('Clear the chat', 'Wyczyść czat', 'Vaciar el chat')}
        aria-label={t('Clear the chat', 'Wyczyść czat', 'Vaciar el chat')}
        aria-haspopup="dialog"
        onClick={() => box.current!.showModal()}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2.5 4h11M6 4V2.8h4V4M4 4l.7 9.2h6.6L12 4M6.6 6.5v4.5M9.4 6.5v4.5" />
        </svg>
      </button>
      <Confirm
        box={box}
        title={t('Delete all messages?', 'Usunąć wszystkie wiadomości?', '¿Eliminar todos los mensajes?')}
        stay={t('Cancel', 'Anuluj', 'Cancelar')}
        go={t('Delete all messages', 'Usuń wszystkie wiadomości', 'Eliminar todos los mensajes')}
        onGo={clear}
      >
        <p>{t('All messages in this chat will be permanently deleted. This action cannot be undone.', 'Wszystkie wiadomości z tego czatu zostaną trwale usunięte. Tej operacji nie można cofnąć.', 'Todos los mensajes de este chat se eliminarán de forma permanente. Esta acción no se puede deshacer.')}</p>
        {paused && <p className="loss">{t('The interrupted work will be dropped too.', 'Przepadnie też przerwana praca.', 'También se perderá el trabajo interrumpido.')}</p>}
        <p className="kept">{t('Ideas, tasks, decisions and project files will stay unchanged.', 'Pomysły, zadania, decyzje i pliki projektu pozostaną bez zmian.', 'Las ideas, tareas, decisiones y archivos del proyecto no cambiarán.')}</p>
      </Confirm>
    </>
  );
}
