import { useState } from 'react';
import { ChannelIcon } from './ChannelIcon.tsx';
import { channelName } from './Board.tsx';
import { ClearChat } from './ClearChat.tsx';
import { Face } from './Face.tsx';
import { t } from './i18n.ts';
import type { Item, MenuState } from './Menu.tsx';
import { ProjectMemory } from './ProjectMemory.tsx';
import * as s from './state.ts';
import { serverState } from './Terminal.tsx';
import type { Update } from './useWork.ts';
import { web } from './web.ts';

/** Kolumna otwartego projektu: jego nazwa, kanały i pamięć. */
export function Channels({ chats, shown, selectChat, server, state, project, update, width, setWidth, channels, channelOf, logins, openMenu, projectMenu, showChat, host, offline }: {
  chats: s.Project[];
  shown: s.Project[];
  selectChat: (folder: string) => void;
  server?: s.Server;
  state: s.State;
  project: s.Project;
  update: Update;
  width: number;
  setWidth: (width: number) => void;
  channels: string[];
  channelOf: (p: s.Project) => string;
  logins: number;
  openMenu: (e: React.MouseEvent, items: MenuState['items']) => void;
  projectMenu: (index: number) => () => Item[];
  showChat: () => void;
  host: string | null;
  offline: string;
}) {
  const { folder } = project.config;
  const [expanded, setExpanded] = useState(false);
  const open = project.notes.filter((n) => n.kind === 'decision' && !n.answer).length;
  const resize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) setWidth(Math.min(420, Math.max(180, e.clientX - e.currentTarget.parentElement!.getBoundingClientRect().left)));
  };
  return (
    <div className="channels" style={{ width }}>
      <button className="project" aria-haspopup="menu" onClick={(e) => openMenu(e, projectMenu(state.current))} onContextMenu={(e) => openMenu(e, projectMenu(state.current))}>
        <i className="tile" style={{ '--color': s.ROLE_COLORS[state.current % s.ROLE_COLORS.length] } as React.CSSProperties}>
          <Face folder={folder} />
        </i>
        <span className="name">{web ? s.fullName(project) : s.folderName(folder)}</span>
        <span className="dots-menu">
          <svg viewBox="0 0 24 24">
            <circle cx="5" cy="12" r="2" />
            <circle cx="12" cy="12" r="2" />
            <circle cx="19" cy="12" r="2" />
          </svg>
        </span>
      </button>
      {channels.map((name) => (
        <div key={name} className="channel-row">
          <button
            className={channelOf(project) === name ? 'channel active' : 'channel'}
            aria-expanded={name === 'general' && !web ? expanded : undefined}
            onClick={() => {
              if (name === 'general' && !web) {
                setExpanded(channelOf(project) !== name || !expanded);
                if (channelOf(project) === name) return;
              }
              showChat();
              update(folder, (p) => ({ ...p, channel: name }));
            }}
          >
            <ChannelIcon name={name} />
            {channelName(name)}
            {name === 'general' && !web && <svg className="chat-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m6 4 4 4-4 4" /></svg>}
            {name === 'terminal' && server && <i className={`light ${serverState(server)[0]}`} title={serverState(server)[1]} />}
            {name === 'decisions' && open > 0 && <i className="count">{open}</i>}
            {name === 'general' && logins > 0 && <i className="count" title={t('Sign-ins needed', 'Trzeba się zalogować', 'Hay que iniciar sesión')}>{logins}</i>}
          </button>
          {name === 'general' && !web && <ClearChat paused={!!project.paused} clear={() => update(folder, s.clearChat)} />}
          {name === 'general' && !web && expanded && (
            <div className="project-chats">
              {chats.map((chat) => {
                const dir = chat.config.folder;
                const current = dir === folder && channelOf(project) === name;
                const full = !shown.includes(chat) && shown.length >= s.MAX_CHATS;
                const title = s.chatTitle(chat);
                return <button key={dir} className="channel" aria-current={current || undefined}
                  title={full ? t('Hide a chat first', 'Najpierw schowaj jedną rozmowę', 'Oculta un chat primero') : title}
                  disabled={full} onClick={() => selectChat(dir)}>
                  <span>{title}</span>
                </button>;
              })}
            </div>
          )}
        </div>
      ))}
      {!web && state.projects.filter(p => s.isMain(p.config.folder)).map(p => <ProjectMemory key={p.config.folder} project={p} visible={p.config.folder===s.mainOf(folder)} update={update} />)}
      {web && (
        <div className="me">
          <span className="account online">{(host ?? t('Guest', 'Gość', 'Invitado'))[0].toUpperCase()}</span>
          <div>
            <b>{host ?? t('Guest', 'Gość', 'Invitado')}</b>
            <small>{offline ? t('No connection', 'Brak połączenia', 'Sin conexión') : t('Connected to the computer', 'Połączono z komputerem', 'Conectado al equipo')}</small>
          </div>
        </div>
      )}
      <div className="resize" onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={resize} onDoubleClick={() => setWidth(208)} title={t('Drag to resize, double-click to reset', 'Przeciągnij, aby zmienić szerokość; dwuklik przywraca zwykłą', 'Arrastra para cambiar el ancho; doble clic para restablecer')} />
    </div>
  );
}
