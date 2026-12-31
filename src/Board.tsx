// Kanały #pomysły, #budowa i #decyzje: listy tego, co agenci odłożyli z rozmowy.
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { t } from './i18n.ts';
import type { Item, MenuState } from './Menu.tsx';
import { Answer } from './Answer.tsx';
import { Message } from './Chat.tsx';
import type { Known } from './mentions.ts';
import { crew, agentColor, clock, ME, RED, ROLE_COLORS, type Kind, type Note, type Project, movedTo, ticked } from './state.ts';

export const BOARDS: Record<string, { kind: Kind; empty: string }> = {
  ideas: { kind: 'idea', empty: t('Ideas from the general chat land here.', 'Tu trafią pomysły z rozmowy ogólnej.', 'Aquí llegan las ideas del chat general.') },
  build: { kind: 'task', empty: t('Tasks land here.', 'Tu trafią zadania.', 'Aquí llegan las tareas.') },
  decisions: { kind: 'decision', empty: t('The team asks here when it needs your answer.', 'Tu zespół zapyta, gdy będzie potrzebował Twojej odpowiedzi.', 'Aquí pregunta el equipo cuando necesita tu respuesta.') },
};

const NAMES: Record<string, [string, string]> = { general: ['ogólny', 'general'], ideas: ['pomysły', 'ideas'], build: ['budowa', 'desarrollo'], decisions: ['decyzje', 'decisiones'], terminal: ['terminal', 'terminal'], github: ['github', 'github'] };
export const channelName = (id: string) => id === 'general' ? 'Chat' : id === 'sentry' ? 'Sentry' : t(id, ...NAMES[id]);

type Props = {
  /** nazwa kanału z listą do zmiany, wspólna dla wszystkich widoków okna */
  title: React.ReactNode;
  project: Project;
  channel: string;
  change: (notes: Note[]) => void;
  remove: (note: Note) => void;
  answer: (note: Note, text: string, files?: string[]) => boolean;
  run: (note: Note) => void;
  openMenu: (e: React.MouseEvent, items: MenuState['items']) => void;
};

export function Board({ title, project, channel, change, remove, answer, run, openMenu }: Props) {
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
    !!project.checking?.job.notes?.includes(note.id) ||
    !!project.batch?.jobs.some((j) => j.note === note.id) ||
    project.queue.some((o) => o.note === note.id || o.job?.note === note.id);
  const mark = (note: Note) => change(ticked(project.notes, note.id));
  const key = JSON.stringify({
    agents: crew(project),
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
      onClick: () => change(movedTo(project.notes, note.id, kind)),
    });
    return [
      ...(note.kind === 'idea' ? [move(t('Move to build', 'Przenieś do: budowa', 'Mover a desarrollo'), 'task')] : []),
      ...(note.kind === 'task' ? [move(t('Move to ideas', 'Przenieś do: pomysły', 'Mover a ideas'), 'idea')] : []),
      { label: t('Delete', 'Usuń', 'Eliminar'), color: RED, onClick: () => remove(note) },
    ];
  };

  return (
    <main>
      <div className="header">
        {title}
        {track && all.length > 0 && (
          <div className="filter">
            {(['all', 'todo', 'done'] as const).map((k) => (
              <button key={k} className={show === k ? 'on' : ''} onClick={() => setShow(k)}>
                {k === 'all' ? t('All', 'Wszystko', 'Todo') : k === 'todo' ? `${t('To do', 'Do zrobienia', 'Por hacer')} ${left}` : `${t('Done', 'Zrobione', 'Hecho')} ${all.length - left}`}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="messages board" ref={list}>
        {notes.length === 0 && <p className="empty">{all.length === 0 ? board.empty : t('Nothing here.', 'Nic tu nie ma.', 'No hay nada aquí.')}</p>}
        {notes.map((note) => {
          const agent = project.config.agents.find((x) => x.name === note.by);
          // czas bierzemy z numeru notatki, który zaczyna się od chwili zapisu
          const at = Number(note.id.split('-')[0]);
          const time = at > 1e12 ? `${new Date(at).toLocaleDateString(t('en-GB', 'pl-PL', 'es-ES'), { day: 'numeric', month: 'short', year: 'numeric' })}, ${clock(at)}` : '';
          const post = { author: note.by, color: agentColor(project.config, note.by), tool: agent?.tool, time, text: note.text };
          return (
            <div className={note.done ? 'note done' : 'note'} key={note.id} onContextMenu={(e) => openMenu(e, menu(note))}>
              <Message post={post} known={known} />
              {track && !note.done && !working(note) && (
                <button className="status run" onClick={() => run(note)} title={t('Send this to the team', 'Wyślij to do zespołu', 'Enviar esto al equipo')}>
                  ▶ {t('Run', 'Uruchom', 'Ejecutar')}
                </button>
              )}
              {/* „Do zrobienia” nie jest przyciskiem: do zrobienia wystarczy „Uruchom”; klikalny jest tylko stan w toku lub zrobione */}
              {track && (note.done || working(note)) && (
                <button className={working(note) ? 'status busy' : 'status'} onClick={() => mark(note)} title={t('Marked automatically; click to change', 'Oznacza się samo; kliknij, żeby zmienić', 'Marcado automáticamente; haz clic para cambiarlo')}>
                  {note.done ? `✓ ${t('Done', 'Zrobione', 'Hecho')}` : working(note) ? `◔ ${t('In progress', 'W toku', 'En curso')}` : `○ ${t('To do', 'Do zrobienia', 'Por hacer')}`}
                </button>
              )}
              {note.kind === 'decision' &&
                (note.answer ? (
                  <>
                    {/* Twoja odpowiedź z cytatem pytania nad nią, jak odpowiedź na Discordzie */}
                    <div className="reply" title={note.text}>
                      <b style={{ color: post.color }}>@{note.by}</b>
                      <span>{note.text}</span>
                    </div>
                    <Message post={{ author: note.fileAnswer ? 'DECISIONS.md' : ME, color: '#fff', time, text: note.answer }} known={known} />
                  </>
                ) : (
                  <Answer note={note} answer={answer} folder={project.config.folder} />
                ))}
              <button className="more" aria-haspopup="menu" title={t('More', 'Więcej', 'Más')} onClick={(e) => openMenu(e, menu(note))}>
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
            placeholder={t('Write an idea and press Enter', 'Wpisz pomysł i naciśnij Enter', 'Escribe una idea y pulsa Enter')}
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


