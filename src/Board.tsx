// Kanały #pomysły, #budowa i #decyzje: listy tego, co agenci odłożyli z rozmowy.
import { useState } from 'react';
import { t } from './i18n.ts';
import type { Item, MenuState } from './Menu.tsx';
import { RED, type Kind, type Note, type Project } from './state.ts';

export const BOARDS: Record<string, { kind: Kind; empty: string }> = {
  ideas: { kind: 'idea', empty: t('Ideas from the #general chat land here.', 'Tu trafią pomysły z rozmowy na #ogólny.') },
  build: { kind: 'task', empty: t('Tasks land here.', 'Tu trafią zadania.') },
  decisions: { kind: 'decision', empty: t('The team asks here when it needs your answer.', 'Tu zespół zapyta, gdy będzie potrzebował Twojej odpowiedzi.') },
};

const NAMES: Record<string, string> = { general: 'ogólny', ideas: 'pomysły', build: 'budowa', decisions: 'decyzje' };
export const channelName = (id: string) => t(id, NAMES[id]);

type Props = {
  project: Project;
  channel: string;
  change: (notes: Note[]) => void;
  answer: (note: Note, text: string) => boolean;
  openMenu: (e: React.MouseEvent, items: MenuState['items']) => void;
};

export function Board({ project, channel, change, answer, openMenu }: Props) {
  const board = BOARDS[channel];
  const notes = project.notes.filter((n) => n.kind === board.kind);

  const menu = (note: Note) => (): Item[] => {
    const move = (label: string, kind: Kind): Item => ({
      label,
      onClick: () => change(project.notes.map((n) => (n.id === note.id ? { ...n, kind } : n))),
    });
    return [
      ...(note.kind === 'idea' ? [move(t('Move to #build', 'Przenieś do #budowa'), 'task')] : []),
      ...(note.kind === 'task' ? [move(t('Move to #ideas', 'Przenieś do #pomysły'), 'idea')] : []),
      { label: t('Delete', 'Usuń'), color: RED, onClick: () => change(project.notes.filter((n) => n.id !== note.id)) },
    ];
  };

  return (
    <main>
      <div className="header">
        <span className="hash">#</span>
        {channelName(channel)}
      </div>
      <div className="board">
        {notes.length === 0 && <p className="empty">{board.empty}</p>}
        {notes.map((note) => (
          <article className="note" key={note.id} onContextMenu={(e) => openMenu(e, menu(note))}>
            <div className="text">{note.text}</div>
            <small>
              {note.by}
              {note.kind === 'task' && t(' · waiting', ' · czeka')}
            </small>
            {note.kind === 'decision' && <Answer note={note} answer={answer} />}
            <button className="more" title={t('More', 'Więcej')} onClick={(e) => openMenu(e, menu(note))}>
              ⋯
            </button>
          </article>
        ))}
      </div>
    </main>
  );
}

function Answer({ note, answer }: { note: Note; answer: Props['answer'] }) {
  const [own, setOwn] = useState('');
  if (note.answer) return <p className="answered">{t('Your answer', 'Twoja odpowiedź')}: {note.answer}</p>;
  return (
    <div className="options">
      {note.options?.map((option) => (
        <button key={option} onClick={() => answer(note, option)}>
          {option}
        </button>
      ))}
      <input
        placeholder={t('Your own answer + Enter', 'Własna odpowiedź + Enter')}
        value={own}
        onChange={(e) => setOwn(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && own.trim() && answer(note, own.trim())}
      />
    </div>
  );
}
