// Rozmowy projektu pod kanałem „Chat”: przełączanie, nowa rozmowa i usuwanie.
import { useEffect, useRef, useState } from 'react';
import { t } from './i18n.ts';
import { invoke } from './invoke.ts';
import { askFirst } from './Removals.tsx';
import * as s from './state.ts';
import type { WindowLayout } from './useLayout.ts';
import type { SetState, Update } from './useWork.ts';

/** Gałąź, na której stoi rozmowa. Bez gita nie ma czego pokazać. */
function Branch({ chat }: { chat: s.Project }) {
  const { folder } = chat.config;
  const [branch, setBranch] = useState<string | null>(null);
  // zadanie zakłada gałąź na początku pracy, a scala ją na końcu
  const stamp = `${s.idle(chat)} ${Object.values(chat.chats).map((c) => c.worktree?.branch ?? '').join()}`;
  useEffect(() => {
    let stale = false;
    const read = () => void invoke<string | null>('chat_branch', { folder }).then((found) => !stale && setBranch(found), () => {});
    read();
    window.addEventListener('focus', read);
    return () => {
      stale = true;
      window.removeEventListener('focus', read);
    };
  }, [folder, stamp]);
  return branch && <small title={branch}>{branch}</small>;
}

export function ProjectChats({ chats, shown, folder, active, select, view, setState, update, forget }: {
  chats: s.Project[];
  shown: s.Project[];
  folder: string;
  /** Otwarty jest kanał „Chat”, więc bieżąca rozmowa jest zaznaczona. */
  active: boolean;
  select: (folder: string) => void;
  view: WindowLayout;
  setState: SetState;
  update: Update;
  /** Usuwa zapisaną historię rozmowy. */
  forget: (folder: string) => void;
}) {
  const { setFolded, setOrder } = view;
  const opening = useRef(false);
  const [creating, setCreating] = useState(false);
  // usuwane rozmowy znikają od razu, a wracają, gdy usunięcie się nie uda
  const [going, setGoing] = useState<string[]>([]);
  const full = shown.length >= s.MAX_CHATS;
  const hideFirst = t('Hide a chat first', 'Najpierw schowaj jedną rozmowę', 'Oculta un chat primero');
  const beside = t('Open beside', 'Otwórz obok', 'Abrir al lado');
  const problem = (error: unknown, at = folder) => update(at, (p) => ({ ...s.say(p, 'koordo', s.RED, String(error), Date.now()), channel: 'general' }));
  const add = () => {
    if (opening.current) return;
    opening.current = true;
    setCreating(true);
    const from = s.mainOf(folder);
    invoke<string>('chat_open', { folder: from })
      .then((dir) => {
        // numer mógł należeć do usuniętej rozmowy
        forget(dir);
        setFolded((all) => all.filter((x) => x !== dir));
        setState((st) => st && s.addChat(st, from, dir, Date.now()));
      })
      .catch((error) => problem(error))
      .finally(() => {
        opening.current = false;
        setCreating(false);
      });
  };
  const remove = (dir: string) => {
    const next = shown.find((chat) => chat.config.folder !== dir)?.config.folder ?? s.mainOf(dir);
    setGoing((all) => [...all, dir]);
    setFolded((all) => [...all.filter((x) => x !== dir && x !== next), dir]);
    if (dir === folder) setState((st) => st && { ...st, current: Math.max(0, st.projects.findIndex((p) => p.config.folder === next)) });
    invoke('chat_remove', { folder: dir })
      .then(() => {
        setFolded((all) => all.filter((x) => x !== dir));
        setOrder((all) => all.filter((x) => x !== dir));
        setState((st) => {
          const index = st ? st.projects.findIndex((p) => p.config.folder === dir) : -1;
          return st && index >= 0 ? s.removeProject(st, index) : st;
        });
      })
      .catch((error) => problem(error, dir === folder ? next : folder))
      .finally(() => setGoing((all) => all.filter((x) => x !== dir)));
  };
  const ask = (title: string, dir: string) => askFirst({
    title: t(`Delete the chat “${title}”?`, `Usunąć rozmowę „${title}”?`, `¿Eliminar el chat “${title}”?`),
    text: <>
      <p>{t('All its messages will be permanently deleted. This action cannot be undone.', 'Wszystkie jej wiadomości zostaną trwale usunięte. Tej operacji nie można cofnąć.', 'Todos sus mensajes se eliminarán de forma permanente. Esta acción no se puede deshacer.')}</p>
      <p className="kept">{t('A chat with work that is not merged yet will not be deleted.', 'Rozmowa z niescaloną jeszcze pracą nie zostanie usunięta.', 'Un chat con trabajo aún sin fusionar no se eliminará.')}</p>
    </>,
    go: t('Delete chat', 'Usuń rozmowę', 'Eliminar chat'),
    onGo: () => remove(dir),
  });
  return (
    <div className="project-chats">
      {chats.filter((chat) => !going.includes(chat.config.folder)).map((chat) => {
        const dir = chat.config.folder;
        const title = s.chatTitle(chat);
        const blocked = full && !shown.includes(chat);
        const { busy } = s.look(chat);
        const label = busy ? t('An agent is working in this chat', 'W tej rozmowie pracuje agent', 'Un agente trabaja en este chat') : t('Delete chat', 'Usuń rozmowę', 'Eliminar chat');
        return (
          <div key={dir} className="project-chat">
            <button className="channel" aria-current={(active && dir === folder) || undefined} title={title} onClick={() => select(dir)}>
              <span>{title}</span>
              <Branch chat={chat} />
            </button>
            {!shown.includes(chat) && (
              <button className="beside" title={blocked ? hideFirst : beside} aria-label={`${beside}: ${title}`} disabled={blocked} onClick={() => setFolded((all) => all.filter((x) => x !== dir))}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5" /><path d="M12 4v16" /></svg>
              </button>
            )}
            {!s.isMain(dir) && (
              <button className="erase" title={label} aria-label={`${label}: ${title}`} aria-haspopup="dialog" disabled={busy} onClick={() => ask(title, dir)}>
                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4.5 4.5 7 7m0-7-7 7" /></svg>
              </button>
            )}
          </div>
        );
      })}
      <button className="channel new-chat" title={full ? hideFirst : undefined} disabled={full} aria-busy={creating || undefined} onClick={add}>
        <span>{creating ? t('Creating the chat…', 'Tworzę rozmowę…', 'Creando el chat…') : t('+ New chat', '+ Nowa rozmowa', '+ Nuevo chat')}</span>
      </button>
    </div>
  );
}
