import { invoke } from '@tauri-apps/api/core';
import { useRef, useState, useSyncExternalStore } from 'react';
import { Avatar } from './Chat.tsx';
import { dropPaths, hasFiles } from './drop.ts';
import { Face } from './Face.tsx';
import { FriendsButton } from './Friends.tsx';
import { t } from './i18n.ts';
import type { Item, MenuState } from './Menu.tsx';
import { Notices } from './Notices.tsx';
import { Phone, type Lan } from './Phone.tsx';
import type { useRemote } from './remote.ts';
import * as work from './workLog.ts';
import { UpdateToasts } from './Settings.tsx';
import * as s from './state.ts';
import { Usage } from './Usage.tsx';
import type { Clis } from './useClis.ts';
import type { SetState, Update } from './useWork.ts';
import { web } from './web.ts';

/** Pasek projektów po lewej: ikony ze stanem pracy, telefon, ustawienia i konto. */
export function Rail({ state, folded, project, setState, update, servers, menu, openMenu, projectMenu, move, fresh, setFresh, addProject, lan, setLan, phone, setPhone, setSettings, clis, updating, waiting, updateCli, account, host, showChat }: {
  state: s.State;
  /** schowane rozmowy: projekt otwiera się na tej, która została na ekranie */
  folded: string[];
  project?: s.Project;
  setState: SetState;
  update: Update;
  servers: s.Server[];
  menu?: MenuState;
  openMenu: (e: React.MouseEvent, items: MenuState['items']) => void;
  projectMenu: (index: number) => () => Item[];
  move: (from: number, to: number) => void;
  fresh: string[];
  setFresh: React.Dispatch<React.SetStateAction<string[]>>;
  addProject: () => void;
  lan?: Lan;
  setLan: (lan?: Lan) => void;
  phone?: number;
  setPhone: (bottom?: number) => void;
  setSettings: (page: 'account' | 'friends' | 'general') => void;
  account: ReturnType<typeof useRemote>;
  host: string | null;
  showChat: () => void;
} & Pick<Clis, 'clis' | 'updating' | 'waiting' | 'updateCli'>) {
  // projekt przeciągany na pasku (indeks)
  const dragged = useRef<number | undefined>(undefined);
  // podpowiedź nad ikoną projektu w pasku po lewej
  const [tip, setTip] = useState<{ i: number; x: number; y: number }>();
  const [lanError, setLanError] = useState('');
  const sharing = useSyncExternalStore(work.subscribe, work.snapshot).state === 'on';
  const toggleLan = () => {
    setLanError('');
    if (lan) return void invoke('lan_stop').then(() => setLan(undefined));
    invoke<Lan>('lan_start').then(setLan, (error) => setLanError(String(error)));
  };

  // podpowiedź nie ma sensu pod otwartym menu, które otwiera się w tym samym miejscu
  const tipped = !menu && tip && state.projects[tip.i];
  const tippedChats = !tipped ? [] : web ? [tipped] : s.chatsOf(state.projects, tipped.config.folder);
  const questions = tippedChats.flatMap(s.waitingFor);
  const agentsBusy = state.projects.some((p) => s.look(p).busy);
  const here = (all: s.Project[]) => !!project && all.includes(project);
  return (
    <nav
      className="rail"
      // folder upuszczony na pasek staje się projektem; ścieżkę odczytuje Rust (drop.rs)
      onDragOver={(e) => hasFiles(e.dataTransfer) && e.preventDefault()}
      onDrop={(e) => {
        if (!hasFiles(e.dataTransfer)) return;
        e.preventDefault();
        dropPaths(e.dataTransfer.files, false);
      }}
    >
      {state.projects.map((p, i) => {
        // kolejne rozmowy nie mają własnej ikony; ich stan pokazuje ikona projektu
        if (!web && !s.isMain(p.config.folder)) return null;
        const all = web ? [p] : s.chatsOf(state.projects, p.config.folder);
        const waiting = all.some((x) => s.look(x).waiting > 0);
        const done = !waiting && !here(all) && all.some((x) => fresh.includes(x.config.folder)) && !all.some((x) => s.look(x).busy);
        return <button
          key={p.config.folder}
          className={here(all) ? 'server active' : 'server'}
          style={{ '--color': s.ROLE_COLORS[i % s.ROLE_COLORS.length] } as React.CSSProperties}
          aria-label={waiting ? `${s.fullName(p)}: ${t('waiting for you', 'czeka na Ciebie', 'te está esperando')}` : done ? `${s.fullName(p)}: ${t('work is finished', 'praca skończona', 'el trabajo ha terminado')}` : s.fullName(p)}
          onMouseEnter={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            setTip({ i, x: box.right + 14, y: box.top });
          }}
          onMouseLeave={() => setTip(undefined)}
          draggable={!web}
          onDragStart={() => { dragged.current = i; setTip(undefined); }}
          onDragOver={(e) => dragged.current !== undefined && e.preventDefault()}
          onDrop={() => { const from = dragged.current; dragged.current = undefined; if (from !== undefined) move(from, i); }}
          onClick={() => !here(all) && setState({ ...state, current: state.projects.indexOf(all.find((x) => !folded.includes(x.config.folder)) ?? p) })}
          onContextMenu={(e) => { if (web) return; setTip(undefined); openMenu(e, projectMenu(i)); }}
        >
          <span><Face folder={p.config.folder} /></span>
          {waiting && <i className="dot needs-you" />}
          {done && <i className="dot all-done"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 8.5l2.8 2.8L12 5.5" /></svg></i>}
          {s.runningIds({ projects: all, current: 0 }).length > 0 ? (
            <i className="dot busy" />
          ) : (
            servers.some((x) => x.running && x.folder === p.config.folder) && <i className="dot on" />
          )}
        </button>;
      })}
      {!web && <button className="server add" title={t('Add project', 'Dodaj projekt', 'Añadir proyecto')} onClick={addProject}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
      </button>}
      {tipped && (
        <div className="tip" style={{ left: tip.x, top: tip.y }}>
          <b>{s.fullName(tipped)}</b>
          <small>{tipped.config.folder}</small>
          {tippedChats.flatMap((p) => p.config.agents.filter((a) => p.chats[a.name]?.run !== undefined).map((a) => (
            <span key={`${p.config.folder} ${a.name}`} className="working">
              <Avatar name={a.name} color={s.agentColor(p.config, a.name)} tool={s.logoOf(a)} size={20} />
              {a.name} <em>{t('is working', 'pracuje', 'está trabajando')}</em>
            </span>
          )))}
          {questions.length > 0 && (
            <div className="asks">
              <em>{t('Waiting for you', 'Czeka na Ciebie', 'Te está esperando')}</em>
              {questions.slice(0, 3).map((text, i) => <span key={i}>{text}</span>)}
              {questions.length > 3 && <small>{t(`and ${questions.length - 3} more`, `i jeszcze ${questions.length - 3}`, `y ${questions.length - 3} más`)}</small>}
            </div>
          )}
          {!questions.length && tippedChats.some((p) => fresh.includes(p.config.folder)) && !tippedChats.some((p) => s.look(p).busy) && (
            <span className="finished">{t('Work is finished', 'Praca skończona', 'El trabajo ha terminado')}</span>
          )}
        </div>
      )}
      {!web && <Usage running={s.runningIds(state).length} />}
      {!web && <button
        className={lan ? 'gear phone on' : 'gear phone'}
        title={t('Phone', 'Telefon', 'Teléfono')}
        aria-label={t('Phone', 'Telefon', 'Teléfono')}
        onClick={(e) => setPhone(phone === undefined ? window.innerHeight - e.currentTarget.getBoundingClientRect().bottom : undefined)}
      >
        <svg viewBox="0 0 24 24">
          <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
          <path d="M11 18.5h2" />
        </svg>
      </button>}
      <button
        className="gear"
        title={clis?.some((c) => c.newer) ? t('Settings: agent updates available', 'Ustawienia: są aktualizacje agentów', 'Ajustes: hay actualizaciones de agentes') : t('Settings', 'Ustawienia', 'Ajustes')}
        aria-label={t('Settings', 'Ustawienia', 'Ajustes')}
        onClick={() => setSettings('general')}
      >
        {clis?.some((c) => c.newer) && <i className="dot busy" />}
        <svg viewBox="0 0 24 24">
          <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      </button>
      {phone !== undefined && <Phone phone={phone} setPhone={setPhone} lan={lan} lanError={lanError} toggleLan={toggleLan} openAccount={() => setSettings('account')} />}
      <Notices
        projects={state.projects}
        finished={(dir) => setFresh((all) => [...all.filter((x) => x !== dir), dir])}
        open={(folder, channel) => {
          if (channel === 'friends') return setSettings('friends');
          showChat();
          setState((st) => st && { ...st, current: Math.max(0, st.projects.findIndex((p) => p.config.folder === folder)) });
          update(folder, (p) => ({ ...p, channel }));
        }}
      />
      <UpdateToasts busy={agentsBusy} clis={clis} updating={updating} waiting={waiting} updateCli={updateCli} />
      {sharing && <button
        className="gear"
        title={t('You are sharing your work with Koordo’s authors', 'Udostępniasz przebieg pracy autorom Koordo', 'Compartes tu trabajo con los autores de Koordo')}
        aria-label={t('You are sharing your work with Koordo’s authors', 'Udostępniasz przebieg pracy autorom Koordo', 'Compartes tu trabajo con los autores de Koordo')}
        onClick={() => setSettings('account')}
      >
        <i className="dot on" />
        <svg viewBox="0 0 24 24"><path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></svg>
      </button>}
      {!web && account.email && <FriendsButton open={() => setSettings('friends')} />}
      {account.config && (
        <button
          className={`account${account.state === 'online' ? ' online' : ''}`}
          title={account.email ? `${account.email}${account.state === 'online' ? ` · ${t('online', 'połączono', 'en línea')}` : ''}` : t('Sign in for remote work', 'Zaloguj się do pracy zdalnej', 'Inicia sesión para trabajar a distancia')}
          aria-label={account.email ?? t('Sign in', 'Zaloguj', 'Iniciar sesión')}
          onClick={() => setSettings('account')}
        >
          {account.email ? (
            account.email[0].toUpperCase()
          ) : (
            <svg viewBox="0 0 24 24">
              <circle cx="12" cy="8.5" r="3.5" />
              <path d="M4.5 20c.8-4 4-6 7.5-6s6.7 2 7.5 6" />
            </svg>
          )}
        </button>
      )}
      {web && (
        <span className="account online" title={host ?? t('Guest', 'Gość', 'Invitado')}>
          {(host ?? t('Guest', 'Gość', 'Invitado'))[0].toUpperCase()}
        </span>
      )}
    </nav>
  );
}
