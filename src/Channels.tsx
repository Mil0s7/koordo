import { ChannelIcon } from './ChannelIcon.tsx';
import { channelName } from './Board.tsx';
import { Face } from './Face.tsx';
import { t } from './i18n.ts';
import type { Item, MenuState } from './Menu.tsx';
import { ProjectMemory } from './ProjectMemory.tsx';
import * as s from './state.ts';
import type { Update } from './useWork.ts';
import { web } from './web.ts';

/** Kolumna otwartego projektu: jego nazwa, kanały i pamięć. */
export function Channels({ state, project, update, width, setWidth, channels, channelOf, logins, openMenu, setMenu, projectMenu, showChat, host, offline }: {
  state: s.State;
  project: s.Project;
  update: Update;
  width: number;
  setWidth: (width: number) => void;
  channels: string[];
  channelOf: (p: s.Project) => string;
  logins: number;
  openMenu: (e: React.MouseEvent, items: MenuState['items']) => void;
  setMenu: (menu: MenuState) => void;
  projectMenu: (index: number) => () => Item[];
  showChat: () => void;
  host: string | null;
  offline: string;
}) {
  const { folder } = project.config;
  const open = project.notes.filter((n) => n.kind === 'decision' && !n.answer).length;
  const resize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) setWidth(Math.min(420, Math.max(180, e.clientX - e.currentTarget.parentElement!.getBoundingClientRect().left)));
  };
  return (
    <div className="channels" style={{ width }}>
      <button className="project" onClick={(e) => openMenu(e, projectMenu(state.current))} onContextMenu={(e) => openMenu(e, projectMenu(state.current))}>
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
            onClick={() => (showChat(), update(folder, (p) => ({ ...p, channel: name })))}
          >
            <ChannelIcon name={name} />
            {channelName(name)}
            {name === 'decisions' && open > 0 && <i className="count">{open}</i>}
            {name === 'general' && logins > 0 && <i className="count" title={t('Sign-ins needed', 'Trzeba się zalogować', 'Hay que iniciar sesión')}>{logins}</i>}
          </button>
          {name === 'general' && !web && (
            <button
              className="wipe"
              title={t('Clear the chat', 'Wyczyść czat', 'Vaciar el chat')}
              aria-label={t('Clear the chat', 'Wyczyść czat', 'Vaciar el chat')}
              // skasowanych wiadomości nie da się przywrócić, więc potrzebne drugie kliknięcie
              onClick={(e) => setMenu({ x: e.clientX, y: e.clientY, items: () => [{ label: project.paused ? t('Delete all messages and drop the interrupted work', 'Usuń wiadomości i przerwaną pracę (nie da się cofnąć)', 'Borrar los mensajes y el trabajo interrumpido') : t('Delete all messages (cannot be undone)', 'Usuń wszystkie wiadomości (nie da się cofnąć)', 'Borrar todos los mensajes (no se puede deshacer)'), color: s.RED, onClick: () => update(folder, s.clearChat) }] })}
            >
              <svg viewBox="0 0 16 16">
                <path d="M2.5 4h11M6 4V2.8h4V4M4 4l.7 9.2h6.6L12 4M6.6 6.5v4.5M9.4 6.5v4.5" />
              </svg>
            </button>
          )}
        </div>
      ))}
      {!web && state.projects.filter(p => s.isMain(p.config.folder)).map(p => <ProjectMemory key={p.config.folder} project={p} channel={project.channel} visible={p.config.folder===s.mainOf(folder)} update={update} />)}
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
