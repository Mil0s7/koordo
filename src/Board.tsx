// Kanały #pomysły, #budowa i #decyzje: listy tego, co agenci odłożyli z rozmowy.
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { t } from './i18n.ts';
import type { Item, MenuState } from './Menu.tsx';
import { Message } from './Chat.tsx';
import type { Known } from './mentions.ts';
import { agentColor, clock, ME, RED, ROLE_COLORS, type Kind, type Note, type Project } from './state.ts';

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
  run: (note: Note) => void;
  openMenu: (e: React.MouseEvent, items: MenuState['items']) => void;
};

export function Board({ project, channel, change, answer, run, openMenu }: Props) {
  const board = BOARDS[channel];
  const all = project.notes.filter((n) => n.kind === board.kind);
  // pomysły i zadania mają stan „zrobione”; decyzje mają własny (odpowiedź)
  const track = board.kind !== 'decision';
  const [show, setShow] = useState<'all' | 'todo' | 'done'>('all');
  const left = all.filter((n) => !n.done).length;
  const notes = track ? all.filter((n) => show === 'all' || (show === 'done') === !!n.done) : all;
  // trwa praca nad wpisem: agent myśli, zlecenie czeka, programista pracuje, trwają sprawdzenia albo recenzja
  const working = (note: Note) =>
    Object.values(project.chats).some((c) => c.run !== undefined && (c.note === note.id || c.job?.note === note.id)) ||
    project.checking?.job.note === note.id ||
    project.queue.some((o) => o.note === note.id || o.job?.note === note.id);
  const mark = (note: Note) => change(project.notes.map((n) => (n.id === note.id ? { ...n, done: !n.done } : n)));
  const key = JSON.stringify({
    agents: project.config.agents.map((a) => ({ name: a.name, color: agentColor(project.config, a.name) })),
    projects: [{ folder: project.config.folder, color: ROLE_COLORS[0] }],
  });
  const [draft, setDraft] = useState('');
  // wpisy są od najstarszego, więc jak na czacie zaczynamy od dołu, gdzie są najnowsze
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    list.current!.scrollTop = list.current!.scrollHeight;
  }, [project.config.folder, channel, notes.length]);
  const known = useMemo(() => JSON.parse(key) as Known, [key]);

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
        {track && all.length > 0 && (
          <div className="filter">
            {(['all', 'todo', 'done'] as const).map((k) => (
              <button key={k} className={show === k ? 'on' : ''} onClick={() => setShow(k)}>
                {k === 'all' ? t('All', 'Wszystko') : k === 'todo' ? `${t('To do', 'Do zrobienia')} ${left}` : `${t('Done', 'Zrobione')} ${all.length - left}`}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="messages board" ref={list}>
        {notes.length === 0 && <p className="empty">{all.length === 0 ? board.empty : t('Nothing here.', 'Nic tu nie ma.')}</p>}
        {notes.map((note) => {
          const agent = project.config.agents.find((x) => x.name === note.by);
          // czas bierzemy z numeru notatki, który zaczyna się od chwili zapisu
          const at = Number(note.id.split('-')[0]);
          const time = at > 1e12 ? `${new Date(at).toLocaleDateString(t('en-GB', 'pl-PL'), { day: 'numeric', month: 'short', year: 'numeric' })}, ${clock(at)}` : '';
          const post = { author: note.by, color: agentColor(project.config, note.by), tool: agent?.tool, time, text: note.text };
          return (
            <div className={note.done ? 'note done' : 'note'} key={note.id} onContextMenu={(e) => openMenu(e, menu(note))}>
              <Message post={post} known={known} />
              {track && !note.done && !working(note) && (
                <button className="status run" onClick={() => run(note)} title={t('Send this to the team', 'Wyślij to do zespołu')}>
                  ▶ {t('Run', 'Uruchom')}
                </button>
              )}
              {/* „Do zrobienia” nie jest przyciskiem: do zrobienia wystarczy „Uruchom”; klikalny jest tylko stan w toku lub zrobione */}
              {track && (note.done || working(note)) && (
                <button className={working(note) ? 'status busy' : 'status'} onClick={() => mark(note)} title={t('Marked automatically; click to change', 'Oznacza się samo; kliknij, żeby zmienić')}>
                  {note.done ? `✓ ${t('Done', 'Zrobione')}` : working(note) ? `◔ ${t('In progress', 'W toku')}` : `○ ${t('To do', 'Do zrobienia')}`}
                </button>
              )}
              {note.kind === 'decision' && (note.answer ? <Message post={{ author: ME, color: '#fff', time: '', text: note.answer }} known={known} /> : <Answer note={note} answer={answer} />)}
              <button className="more" title={t('More', 'Więcej')} onClick={(e) => openMenu(e, menu(note))}>
                ⋯
              </button>
            </div>
          );
        })}
      </div>
      {board.kind === 'idea' && (
        <div className="composer">
          <textarea
            rows={1}
            value={draft}
            placeholder={t('Write an idea and press Enter', 'Wpisz pomysł i naciśnij Enter')}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              if (!draft.trim()) return;
              change([...project.notes, { id: `${Date.now()}-0`, kind: 'idea', text: draft.trim(), by: ME }]);
              setDraft('');
            }}
          />
        </div>
      )}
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
