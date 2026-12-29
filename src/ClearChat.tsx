import { useRef } from 'react';
import { t } from './i18n.ts';

const swallow = (e: MouseEvent) => {
  if (e.detail > 1) e.preventDefault(), e.stopPropagation();
};

/** Kosz przy „ogólny” i okno, które pyta przed usunięciem wiadomości. `paused`: razem z nimi przepada przerwana praca. */
export function ClearChat({ paused, clear }: { paused: boolean; clear: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const close = () => {
    box.current!.close();
    // znikające okno przepuszcza kliknięcia, więc drugi klik z dwukliku nacisnąłby coś w czacie pod nim
    for (const type of ['mousedown', 'click'] as const) {
      window.addEventListener(type, swallow, true);
      setTimeout(() => window.removeEventListener(type, swallow, true), 500);
    }
  };
  const confirm = () => {
    // jedno otwarcie okna to najwyżej jedno usunięcie
    if (!box.current!.open) return;
    close();
    clear();
  };
  // <dialog> sam blokuje tło, zamyka się na Esc i oddaje fokus; Tab trzeba zatrzymać w środku, bo wychodzi do okna przeglądarki
  const trap = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab') return;
    e.preventDefault();
    const buttons = [...box.current!.querySelectorAll('button')];
    buttons[(buttons.indexOf(document.activeElement as HTMLButtonElement) + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length].focus();
  };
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
      <dialog
        className="confirm"
        ref={box}
        role="alertdialog"
        aria-labelledby="clear-title"
        aria-describedby="clear-text"
        onKeyDown={trap}
        onMouseDown={(e) => {
          // tło należy do <dialog>, a treść do <div>
          if (e.target !== e.currentTarget) return;
          // klik w tło nie zabiera fokusu
          e.preventDefault();
          // drugi klik z dwukliku w kosz trafia już w tło i nie zamyka okna
          if (e.detail < 2) close();
        }}
      >
        <div>
          <h2 id="clear-title">{t('Delete all messages?', 'Usunąć wszystkie wiadomości?', '¿Eliminar todos los mensajes?')}</h2>
          <div id="clear-text">
            <p>{t('All messages in this chat will be permanently deleted. This action cannot be undone.', 'Wszystkie wiadomości z tego czatu zostaną trwale usunięte. Tej operacji nie można cofnąć.', 'Todos los mensajes de este chat se eliminarán de forma permanente. Esta acción no se puede deshacer.')}</p>
            {paused && <p className="loss">{t('The interrupted work will be dropped too.', 'Przepadnie też przerwana praca.', 'También se perderá el trabajo interrumpido.')}</p>}
            <p className="kept">{t('Ideas, tasks, decisions and project files will stay unchanged.', 'Pomysły, zadania, decyzje i pliki projektu pozostaną bez zmian.', 'Las ideas, tareas, decisiones y archivos del proyecto no cambiarán.')}</p>
          </div>
          <div className="buttons">
            {/* pierwszy w kolejności, więc po otwarciu dostaje fokus */}
            <button type="button" onClick={close}>{t('Cancel', 'Anuluj', 'Cancelar')}</button>
            <button type="button" className="destroy" onClick={confirm}>{t('Delete all messages', 'Usuń wszystkie wiadomości', 'Eliminar todos los mensajes')}</button>
          </div>
        </div>
      </dialog>
    </>
  );
}
