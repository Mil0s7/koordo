import { invoke } from './invoke.ts';
import { useRef, useState } from 'react';
import { Board, BOARDS, channelName } from './Board.tsx';
import { ChannelIcon } from './ChannelIcon.tsx';
import { logged, Terminal } from './Terminal.tsx';
import { Chat } from './Chat.tsx';
import { t } from './i18n.ts';
import { Issues } from './Issues.tsx';
import { SentryChannel } from './SentryChannel.tsx';
import { type Item, type MenuState, under } from './Menu.tsx';
import type { Sender } from './send.ts';
import type { Card } from './ServiceCard.tsx';
import { askFirst, offerUndo } from './Removals.tsx';
import * as s from './state.ts';
import type { WindowLayout } from './useLayout.ts';
import type { SetCard, SetState, Update } from './useWork.ts';
import { act, web } from './web.ts';

const noLogins = () => {};

const LAYOUT_NAMES: Record<s.Layout, () => string> = {
  auto: () => t('Automatic', 'Automatycznie', 'Automática'),
  rows: () => t('One below another', 'Jedno pod drugim', 'Uno debajo de otro'),
  cols: () => t('Side by side', 'Obok siebie', 'Uno al lado del otro'),
  grid: () => t('Grid', 'Siatka', 'Cuadrícula'),
  main: () => t('One large, the rest beside it', 'Jedno duże, reszta obok', 'Uno grande y el resto al lado'),
};
const tiles = (...boxes: [number, number, number, number][]) => (
  <svg viewBox="0 0 30 20" aria-hidden="true">{boxes.map(([x, y, w, h]) => <rect key={`${x} ${y}`} x={x} y={y} width={w} height={h} rx="1.5" />)}</svg>
);
const LAYOUT_ICONS: Partial<Record<s.Layout, React.ReactNode>> = {
  rows: tiles([0, 0, 30, 9], [0, 11, 30, 9]),
  cols: tiles([0, 0, 8.7, 20], [10.7, 0, 8.7, 20], [21.3, 0, 8.7, 20]),
  grid: tiles([0, 0, 14, 9], [16, 0, 14, 9], [0, 11, 14, 9], [16, 11, 14, 9]),
  main: tiles([0, 0, 19, 20], [21, 0, 9, 9], [21, 11, 9, 9]),
};

/** Nazwa rozmowy w nagłówku okna; kliknięcie zamienia ją w pole. */
function ChatName({ name, set }: { name: string; set: (name: string) => void }) {
  const [editing, setEditing] = useState(false);
  if (!editing)
    return (
      <button className="chat-name" title={`${name}\n${t('Click to rename', 'Kliknij, aby zmienić nazwę', 'Haz clic para cambiar el nombre')}`} onClick={() => setEditing(true)}>
        {name}
      </button>
    );
  return (
    <input
      className="chat-name"
      autoFocus
      maxLength={60}
      defaultValue={name}
      aria-label={t('Chat name', 'Nazwa rozmowy', 'Nombre del chat')}
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          // ten Esc tylko porzuca nazwę, nie zatrzymuje agentów
          e.preventDefault();
          e.currentTarget.value = name;
        }
        if (e.key === 'Escape' || (e.key === 'Enter' && !e.nativeEvent.isComposing)) e.currentTarget.blur();
      }}
      onBlur={(e) => {
        if (e.currentTarget.value.trim() !== name) set(e.currentTarget.value);
        setEditing(false);
      }}
    />
  );
}

/** Rozmowy obok siebie: układ okien, ich granice i menu, a w każdym oknie czat albo tablica. */
export function Panes({ state, project, setState, update, view, chats, shown, channels, channelOf, repo, accounts, servers, cards, card, loginDone, setLogins, openMenu, setMenu, handover, sendTo, answerIn, runNote, setNotes, dismiss, stopAll, forget }: {
  state: s.State;
  project: s.Project;
  setState: SetState;
  update: Update;
  view: WindowLayout;
  chats: s.Project[];
  shown: s.Project[];
  channels: string[];
  channelOf: (p: s.Project) => string;
  repo?: string;
  accounts: s.Accounts;
  servers: s.Server[];
  cards: Record<string, Partial<Record<Card, number>>>;
  card: SetCard;
  loginDone: (from: string, service: string, connected: boolean) => void;
  setLogins: (count: number) => void;
  openMenu: (e: React.MouseEvent, items: MenuState['items']) => void;
  setMenu: (menu: MenuState) => void;
  setNotes: (folder: string, notes: s.Note[]) => void;
  dismiss: (folder: string) => void;
  stopAll: (folder: string) => void;
  /** Usuwa zapisaną historię rozmowy. */
  forget: (folder: string) => void;
} & Sender) {
  const { folder } = project.config;
  const { hidden, setHidden, setFolded, layout, setLayout, order, setOrder, sizes, setSizes } = view;
  // okno niesione za nagłówek i to, nad którym teraz jest
  const [carried, setCarried] = useState<{ from: string; over?: string }>();
  const openingChat = useRef(false);
  const chatsMenuNow = useRef<() => Item[]>(() => []);

  const focusOn = (dir: string) => setState((st) => {
    const index = st ? st.projects.findIndex((p) => p.config.folder === dir) : -1;
    return st && index >= 0 && index !== st.current ? { ...st, current: index } : st;
  });
  const fold = (dir: string) => {
    setFolded((all) => [...all.filter((x) => x !== dir), dir]);
    if (dir === folder) focusOn(s.mainOf(dir));
  };
  const problemHere = (error: unknown) => update(folder, (p) => ({ ...s.say(p, 'koordo', s.RED, String(error), Date.now()), channel: 'general' }));
  const newChat = () => {
    if (openingChat.current) return;
    openingChat.current = true;
    const from = s.mainOf(folder);
    invoke<string>('chat_open', { folder: from })
      .then((dir) => {
        // numer mógł należeć do usuniętej rozmowy
        forget(dir);
        setFolded((all) => all.filter((x) => x !== dir));
        setState((st) => st && s.addChat(st, from, dir, Date.now()));
      })
      .catch(problemHere)
      .finally(() => (openingChat.current = false));
  };
  const deleteChat = (dir: string) =>
    void invoke('chat_remove', { folder: dir })
      .then(() => {
        setFolded((all) => all.filter((x) => x !== dir));
        setOrder((all) => all.filter((x) => x !== dir));
        setState((st) => {
          const index = st ? st.projects.findIndex((p) => p.config.folder === dir) : -1;
          return st && index >= 0 ? s.removeProject(st, index) : st;
        });
      })
      .catch(problemHere);
  const chatsMenu = (): Item[] => {
    const extra = chats.filter((p) => !s.isMain(p.config.folder));
    const full = shown.length >= s.MAX_CHATS;
    return [
      // przy jednym oknie nie ma czego układać
      ...(shown.length > 1 ? [{ label: t('Layout', 'Układ okien', 'Disposición'), choices: s.LAYOUTS.map((id) => ({ label: LAYOUT_NAMES[id](), icon: LAYOUT_ICONS[id] ?? 'Auto', on: id === layout, onClick: () => setLayout(id) })) }, 'sep' as const] : []),
      { label: t('+ New chat beside this one', '+ Nowa rozmowa obok', '+ Nuevo chat al lado'), disabled: full, onClick: newChat },
      ...(extra.length ? ['sep' as const] : []),
      ...extra.map((p): Item => {
        const dir = p.config.folder;
        const visible = shown.includes(p);
        return {
          label: `${s.chatTitle(p)}${s.look(p).busy ? ` · ${t('working', 'pracuje', 'trabajando')}` : ''}`,
          checked: visible,
          keep: true,
          disabled: !visible && full,
          onClick: () => (visible ? fold(dir) : setFolded((all) => all.filter((x) => x !== dir))),
        };
      }),
      ...(extra.length
        ? ['sep' as const, {
            label: t('Delete a chat', 'Usuń rozmowę', 'Eliminar un chat'),
            children: extra.map((p): Item => ({ label: s.chatTitle(p), color: s.RED, disabled: s.look(p).busy, onClick: () => askFirst({
              title: t(`Delete the chat “${s.chatTitle(p)}”?`, `Usunąć rozmowę „${s.chatTitle(p)}”?`, `¿Eliminar el chat “${s.chatTitle(p)}”?`),
              text: <>
                <p>{t('All its messages will be permanently deleted. This action cannot be undone.', 'Wszystkie jej wiadomości zostaną trwale usunięte. Tej operacji nie można cofnąć.', 'Todos sus mensajes se eliminarán de forma permanente. Esta acción no se puede deshacer.')}</p>
                <p className="kept">{t('A chat with work that is not merged yet will not be deleted.', 'Rozmowa z niescaloną jeszcze pracą nie zostanie usunięta.', 'Un chat con trabajo aún sin fusionar no se eliminará.')}</p>
              </>,
              go: t('Delete chat', 'Usuń rozmowę', 'Eliminar chat'),
              onGo: () => deleteChat(p.config.folder),
            }) })),
          }]
        : []),
    ];
  };
  const placed = s.arrange(layout, shown.length);
  const sizeKey = `${layout} ${shown.length}`;
  const even = s.evenSizes(layout, shown.length);
  const size = sizes[sizeKey] ?? even;
  /** Granice między oknami: pionowe zmieniają szerokość, poziome wysokość. */
  const dividers = (['cols', 'rows'] as const).flatMap((axis) => size[axis].slice(1).map((_, i) => {
    const share = (list: number[], n: number) => `${(100 * list.slice(0, n).reduce((a, b) => a + b, 0)) / list.reduce((a, b) => a + b, 0)}%`;
    const wide = axis === 'cols';
    const style: React.CSSProperties = wide
      // w siatce trzech okien dolne zajmuje całą szerokość
      ? { left: share(size.cols, i + 1), height: placed.grid.startsWith('grid') && shown.length === 3 ? share(size.rows, 1) : '100%' }
      : { top: share(size.rows, i + 1), left: placed.grid.startsWith('main') ? share(size.cols, 1) : 0 };
    return (
      <div
        key={`${axis} ${i}`}
        className={`divider ${axis}`}
        style={style}
        title={t('Drag to resize, double-click to even out', 'Przeciągnij, aby zmienić rozmiar; dwuklik wyrównuje', 'Arrastra para cambiar el tamaño; doble clic para igualar')}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const box = e.currentTarget.parentElement!.getBoundingClientRect();
          const [at, min] = wide ? [(e.clientX - box.left) / box.width, 260 / box.width] : [(e.clientY - box.top) / box.height, 170 / box.height];
          setSizes((all) => ({ ...all, [sizeKey]: { ...(all[sizeKey] ?? even), [axis]: s.slide(size[axis], i, at, min) } }));
        }}
        onDoubleClick={() => setSizes((all) => ({ ...all, [sizeKey]: { ...(all[sizeKey] ?? even), [axis]: even[axis] } }))}
      />
    );
  }));
  const tracks = (list: number[]) => list.map((n) => `minmax(0, ${n}fr)`).join(' ');
  const places = s.placeChats(order, shown.map((p) => p.config.folder));
  /** Uchwyt okna: nagłówek z kanałem i nazwą rozmowy. */
  const grip = (dir: string) => shown.length > 1 ? {
    draggable: true,
    title: t('Drag onto another chat to swap their places', 'Przeciągnij na inną rozmowę, aby zamienić je miejscami', 'Arrastra sobre otro chat para intercambiarlos'),
    onDragStart: (e: React.DragEvent) => {
      // własny typ, żeby upuszczenie nad polem wiadomości nic tam nie wpisało
      e.dataTransfer.setData('application/x-koordo-chat', dir);
      e.dataTransfer.effectAllowed = 'move';
      setCarried({ from: dir });
    },
    onDragEnd: () => setCarried(undefined),
  } : {};
  const channelTitle = (p: s.Project) => (
    <div className="grip" {...grip(p.config.folder)}>
    <button
      className="channel-title"
      title={t('Change the channel in this chat', 'Zmień kanał w tej rozmowie', 'Cambiar el canal de este chat')}
      aria-haspopup="menu"
      onClick={(e) => {
        setMenu({ ...under(e.currentTarget), items: () => channels.map((name) => ({ label: channelName(name), icon: <ChannelIcon name={name} />, current: channelOf(p) === name, onClick: () => update(p.config.folder, (now) => ({ ...now, channel: name })) })) });
      }}
    >
      <ChannelIcon name={channelOf(p)} />
      {channelName(channelOf(p))}
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" /></svg>
    </button>
    {shown.length > 1 && (
      <>
        <span className="slash" aria-hidden="true">/</span>
        <ChatName name={s.chatTitle(p)} set={(name) => update(p.config.folder, (now) => s.renameChat(now, name))} />
      </>
    )}
    </div>
  );
  // menu zostaje otwarte po kliknięciu, więc jego pozycje czytają bieżący stan
  chatsMenuNow.current = chatsMenu;

  const sideButton = (side: 'left' | 'right') => {
    const off = hidden.includes(side);
    const label = side === 'left'
      ? off ? t('Show channels', 'Pokaż kanały', 'Mostrar canales') : t('Hide channels', 'Schowaj kanały', 'Ocultar canales')
      : off ? t('Show team', 'Pokaż zespół', 'Mostrar equipo') : t('Hide team', 'Schowaj zespół', 'Ocultar equipo');
    return (
      <button className={`split side-${side}`} title={label} aria-label={label} aria-expanded={!off} onClick={() => setHidden((all) => (off ? all.filter((x) => x !== side) : [...all, side]))}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="2.5" />
          <path d={side === 'left' ? 'M9 4v16' : 'M15 4v16'} />
        </svg>
      </button>
    );
  };

  return (
    <div className={`panes n${shown.length} ${placed.grid}`} style={{ gridTemplateColumns: tracks(size.cols), gridTemplateRows: tracks(size.rows) }}>
      {sideButton('left')}
      {shown.map((p) => {
        const dir = p.config.folder;
        const place = places.indexOf(dir);
        return (
          <div
            // główne okno jest jedno dla wszystkich projektów i pamięta wpisany tekst każdego z nich
            key={web || s.isMain(dir) ? 'main' : dir}
            className={`pane${p === project ? ' active' : ''}${placed.pane(place)}${carried?.from === dir ? ' carried' : carried?.over === dir ? ' target' : ''}`}
            // miejsce daje CSS: przestawianie elementów na stronie gubiłoby przewinięcie rozmów
            style={{ order: place }}
            onDragOver={(e) => {
              if (!carried) return;
              e.preventDefault();
              if (carried.over !== dir) setCarried({ ...carried, over: dir });
            }}
            onDrop={(e) => {
              if (!carried) return;
              e.preventDefault();
              setCarried(undefined);
              if (carried.from !== dir) setOrder((all) => s.swapChats(all, chats.map((x) => x.config.folder), carried.from, dir));
            }}
            onPointerDownCapture={() => focusOn(dir)}
            onFocusCapture={() => focusOn(dir)}
          >
            {/* czat zostaje w tle, żeby nie zgubić wpisanego tekstu */}
            <Chat game={servers.find(x => x.folder === dir && x.kind === 'game')?.script} changeMode={(solo, selected) => {
              if (web) void act('mode', dir, !!solo, selected, solo?.choice?.model);
              update(dir, now => ({ ...now, solo, selected }));
            }} handover={() => handover(p)} title={channelTitle(p)} openMenu={openMenu} active={p === project} accounts={accounts} countLogins={s.isMain(dir) || web ? setLogins : noLogins} openCard={(kind) => card(dir, kind, true)} dismissReady={() => dismiss(dir)} cards={cards[dir] ?? {}} closeCard={(kind) => (card(dir, kind, false), loginDone(dir, kind, false))} project={p} folders={state.projects.map((x) => x.config.folder)} hidden={channelOf(p) !== 'general'} send={(text, images, reply) => sendTo(p, text, images, undefined, undefined, reply)} select={(name) => update(dir, (now) => ({ ...now, selected: name }))} stopAll={() => stopAll(dir)} answer={(note, text, files) => answerIn(p, note, text, files)} />
            {channelOf(p) === 'terminal' && (
              <Terminal title={channelTitle(p)} server={logged(servers, dir)!} />
            )}
            {channelOf(p) === 'github' && repo && (
              <Issues
                title={channelTitle(p)}
                folder={s.mainOf(dir)}
                repo={repo}
                fix={(issue) => update(dir, (now) => ({ ...s.githubFix(now, issue, Date.now()), channel: 'general' }))}
                signIn={() => {
                  card(dir, 'github', true);
                  update(s.mainOf(dir), (now) => ({ ...now, channel: 'general' }));
                }}
              />
            )}
            {channelOf(p) === 'sentry' && (
              <SentryChannel key={s.mainOf(dir)} title={channelTitle(p)} folder={s.mainOf(dir)} koordo={repo?.toLowerCase() === 'mil0s7/koordo'} configure={() => {
                card(dir, 'sentry', true);
                update(s.mainOf(dir), (now) => ({ ...now, channel: 'general' }));
              }} />
            )}
            {BOARDS[p.channel] && (
              <Board
                title={channelTitle(p)}
                project={p}
                channel={p.channel}
                change={(notes) => setNotes(dir, notes)}
                remove={(note) => {
                  const at = p.notes.findIndex((n) => n.id === note.id);
                  setNotes(dir, p.notes.filter((n) => n.id !== note.id));
                  if (!web) offerUndo(t('Entry deleted', 'Usunięto wpis', 'Entrada eliminada'), () => update(dir, (now) => ({ ...now, notes: s.returnNote(now.notes, note, at) })));
                }}
                answer={(note, text, files) => answerIn(p, note, text, files)}
                run={(note) => runNote(p, note)}
                openMenu={openMenu}
              />
            )}
            {shown.length > 1 && !s.isMain(dir) && (
              <div className="pane-tools">
                  <button title={t('Hide (the chat and its work stay)', 'Schowaj (rozmowa i jej praca zostają)', 'Ocultar (el chat y su trabajo se conservan)')} aria-label={`${t('Hide', 'Schowaj', 'Ocultar')}: ${s.chatTitle(p)}`} onClick={() => fold(dir)}>
                    ✕
                  </button>
              </div>
            )}
          </div>
        );
      })}
      {!web && (
        <button
          className="split"
          title={t('Chats side by side', 'Rozmowy obok siebie', 'Chats en paralelo')}
          aria-label={t('Chats side by side', 'Rozmowy obok siebie', 'Chats en paralelo')}
          aria-haspopup="menu"
          onClick={(e) => {
            setMenu({ ...under(e.currentTarget), items: () => chatsMenuNow.current() });
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5" /><path d="M12 4v16" /></svg>
        </button>
      )}
      {sideButton('right')}
      {dividers}
    </div>
  );
}
