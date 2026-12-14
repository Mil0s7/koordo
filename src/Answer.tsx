import { useState } from 'react';
import { t } from './i18n.ts';
import type { Note } from './state.ts';

/** Przyciski z opcjami pytania agenta i pole na własną odpowiedź; ten sam wygląd na #ogólny i #decyzje. */
export function Answer({ note, answer }: { note: Note; answer: (note: Note, text: string) => boolean }) {
  const [own, setOwn] = useState('');
  // odpowiedź widać już w Twojej wiadomości pod spodem
  if (note.answer) return null;
  return (
    <div className="options">
      {note.options?.map((option) => (
        <button key={option} onClick={() => answer(note, option)}>
          {option}
        </button>
      ))}
      <input
        placeholder={t('Your own answer + Enter', 'Własna odpowiedź + Enter', 'Tu propia respuesta + Enter')}
        value={own}
        onChange={(e) => setOwn(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && own.trim() && answer(note, own.trim())}
      />
    </div>
  );
}
