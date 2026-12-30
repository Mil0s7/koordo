// Usuwanie: co da się przywrócić, znika od razu i ma „Cofnij”; reszta najpierw pyta.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { t } from './i18n.ts';
import { Confirm } from './Modal.tsx';

type Ask = { title: string; text: ReactNode; go: string; onGo: () => void };
type Undo = { id: number; text: string; undo: () => void };

const UNDO_MS = 10_000;
let ask: (question: Ask) => void = () => {};
let offer: (undo: Undo) => void = () => {};
let last = 0;

/** Pyta przed usunięciem, którego nie da się cofnąć. */
export const askFirst = (question: Ask) => ask(question);
/** Po usunięciu: powiadomienie z przyciskiem „Cofnij”. */
export const offerUndo = (text: string, undo: () => void) => offer({ id: ++last, text, undo });

/** Usunięty element zabrał ze sobą fokus, więc klawiatura wraca do pisania. */
const land = () => {
  if (document.activeElement === document.body) document.querySelector<HTMLElement>('main:not([hidden]) .composer textarea')?.focus({ preventScroll: true });
};

function Bar({ text, undo, close }: { text: string; undo: () => void; close: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (document.activeElement === document.body) button.current!.focus({ preventScroll: true });
    return () => void setTimeout(land);
  }, []);
  return (
    <div
      className="notice"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) close();
      }}
    >
      <span>{text}</span>
      <button type="button" className="back-again" ref={button} onClick={() => (undo(), close())}>{t('Undo', 'Cofnij', 'Deshacer')}</button>
      <button type="button" className="x" aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>×</button>
      {/* pasek jest też zegarem: styles.css zatrzymuje go pod kursorem i przy fokusie z klawiatury */}
      <i style={{ animationDuration: `${UNDO_MS}ms` }} onAnimationEnd={close} />
    </div>
  );
}

export function Removals() {
  const [question, setQuestion] = useState<Ask>();
  const [undos, setUndos] = useState<Undo[]>([]);
  const box = useRef<HTMLDialogElement>(null);
  ask = setQuestion;
  offer = (undo) => setUndos((all) => [...all, undo]);
  useEffect(() => {
    if (question && !box.current!.open) box.current!.showModal();
  }, [question]);
  return (
    <>
      {/* stoi zawsze, bo czytnik ekranu ogłasza tylko zmiany w obszarze, który już zna */}
      <div className="undo" role="status">
        {undos.map((x) => <Bar key={x.id} text={x.text} undo={x.undo} close={() => setUndos((all) => all.filter((y) => y !== x))} />)}
      </div>
      {question && (
        <Confirm box={box} title={question.title} stay={t('Cancel', 'Anuluj', 'Cancelar')} go={question.go} onGo={() => (question.onGo(), setTimeout(land))}>
          {question.text}
        </Confirm>
      )}
    </>
  );
}
