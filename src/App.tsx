import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Chat } from './Chat.tsx';
import { Menu, type Item, type MenuState } from './Menu.tsx';
import { addAgentItems, RoleWindow, Team, type RoleDraft } from './Team.tsx';
import * as s from './state.ts';

const CHANNELS = ['pomysły', 'budowa', 'decyzje'];
// numery uruchomień nie mogą się powtórzyć po przeładowaniu okna w trybie dev
let lastRun = Date.now();

export function App() {
  const [state, setState] = useState<s.State>();
  const [accounts, setAccounts] = useState<s.Accounts>({});
  const [menu, setMenu] = useState<MenuState>();
  const [role, setRole] = useState<RoleDraft>();
  const [width, setWidth] = useState(() => Number(localStorage.getItem('channels')) || 240);
  const broken = useRef(false);
  const saved = useRef('');
  const running = useRef<number[]>([]);
  const history = useRef<s.History>({});
  const written = useRef('');
  const lastPosts = useRef<unknown[]>([]);
  const historyBroken = useRef(false);
  const closeMenu = useCallback(() => setMenu(undefined), []);

  /** Zmienia projekt wskazany folderem (bieżący może się zmienić w międzyczasie). */
  const update = useCallback((folder: string, change: (p: s.Project) => s.Project) => {
    setState((st) => st && { ...st, projects: st.projects.map((p) => (p.config.folder === folder ? change(p) : p)) });
  }, []);

  useEffect(() => {
    const unlisten = listen<s.AgentEvent>('agent', (e) => setState((st) => st && s.applyEvent(st, e.payload, Date.now())));
    unlisten.then(async () => {
      const { projects, error } = await invoke<{ projects: s.Config[]; error?: string }>('load');
      broken.current = !!error;
      saved.current = JSON.stringify(projects);
      let problem = '';
      try {
        const text = await invoke<string | null>('load_history');
        history.current = text ? JSON.parse(text) : {};
      } catch (e) {
        historyBroken.current = true;
        problem = `Nie wczytałem historii (${e}). Popraw lub usuń historia.json; nie nadpiszę go.`;
      }
      let first = projects.map((c) => s.restore(s.newProject(c), history.current[c.folder]));
      if (problem) first = [s.say(first[0], 'mysl', s.RED, problem, Date.now()), ...first.slice(1)];
      if (error) first = [s.say(first[0], 'mysl', s.RED, `${error}\n\nPopraw plik i uruchom ponownie; nie nadpiszę go.`, Date.now()), ...first.slice(1)];
      setState({ projects: first, current: 0 });
    });
    for (const tool of s.TOOLS) {
      invoke<s.Account>('account', { tool }).then((account) => setAccounts((a) => ({ ...a, [tool]: account })));
    }
    return () => void unlisten.then((stop) => stop());
  }, []);

  // zapis ustawień po każdej zmianie i zatrzymanie agentów, którzy zniknęli ze stanu
  useEffect(() => {
    if (!state) return;
    const ids = s.runningIds(state);
    const gone = running.current.filter((id) => !ids.includes(id));
    if (gone.length) invoke('stop', { ids: gone });
    running.current = ids;

    // historia: serializujemy tylko, gdy zmieniły się wiadomości, sesje lub wybrany agent
    const keys = state.projects.flatMap((p) => [p.posts, p.selected, Object.values(p.chats).map((c) => c.session).join()]);
    if (!historyBroken.current && (keys.length !== lastPosts.current.length || keys.some((k, i) => k !== lastPosts.current[i]))) {
      lastPosts.current = keys;
      history.current = s.remember(history.current, state.projects);
      // ponytail: cały plik przy każdej zmianie; osobny plik na projekt, gdyby urósł do wielu MB
      const text = JSON.stringify(history.current);
      if (text !== written.current) {
        written.current = text;
        invoke('save_history', { text }).catch((error) => console.error(error));
      }
    }

    const projects = state.projects.map((p) => p.config);
    const json = JSON.stringify(projects);
    if (broken.current || json === saved.current) return;
    saved.current = json;
    invoke('save', { projects }).catch((error) =>
      update(projects[state.current].folder, (p) => s.say(p, 'mysl', s.RED, String(error), Date.now())),
    );
  }, [state, update]);

  const ready = !!state;
  useEffect(() => {
    if (!ready) return;
    setState((st) => {
      const projects = st!.projects.map((p) => {
        const config = s.dropWrongEfforts(p.config, accounts);
        return config === p.config ? p : { ...p, config };
      });
      return { ...st!, projects };
    });
  }, [accounts, ready]);

  if (!state) return null;
  const project = state.projects[state.current];
  const folder = project.config.folder;

  const openMenu = (e: React.MouseEvent, items: MenuState['items']) => {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, items });
  };

  const change = (target: string) => (config: s.Config) =>
    update(target, (p) => {
      const problem = s.checkConfig(config);
      return problem ? s.say(p, 'mysl', s.RED, problem, Date.now()) : s.changeConfig(p, config);
    });

  const send = (text: string) => {
    const agent = project.config.agents.find((a) => a.name === project.selected);
    if (!text) return false;
    if (!agent) {
      update(folder, (p) => s.say(p, 'mysl', s.RED, 'Wybierz po prawej, do kogo piszesz.', Date.now()));
      return false;
    }
    const chat = project.chats[agent.name];
    if (chat?.run !== undefined) return false;
    const run = ++lastRun;
    const instructions = project.config.roles.find((r) => r.name === agent.role)?.instructions ?? '';
    update(folder, (p) => {
      const mine = s.say(p, 'Ty', '#fff', `@${agent.name} ${text}`, Date.now());
      return { ...mine, chats: { ...mine.chats, [agent.name]: { session: chat?.session, run, steps: [], started: Date.now() } } };
    });
    invoke('send', { run, folder, agent, instructions, prompt: text, session: chat?.session }).catch((error) => {
      const now = Date.now();
      setState((st) => st && s.applyEvent(s.applyEvent(st, { run, kind: 'error', data: String(error) }, now), { run, kind: 'done' }, now));
    });
    return true;
  };

  const projectMenu = (index: number) => (): Item[] => {
    const target = state.projects[index].config;
    const open = () => setState((st) => st && { ...st, current: index });
    return [
      { label: 'Dodaj agenta', children: addAgentItems(target, accounts, (c) => (open(), change(target.folder)(c))) },
      { label: 'Dodaj rolę…', onClick: () => (open(), setRole({ name: '', instructions: '' })) },
      'sep',
      {
        label: 'Usuń z listy (pliki zostają)',
        color: s.RED,
        disabled: state.projects.length < 2,
        onClick: () => setState((st) => st && s.removeProject(st, index)),
      },
    ];
  };

  const addProject = async () => {
    const picked = await invoke<string | null>('pick_folder');
    if (!picked) return;
    setState((st) => {
      if (!st) return st;
      const next = s.addProject(st, picked);
      if (next.projects.length === st.projects.length) return next;
      // projekt dodany ponownie dostaje swoją dawną rozmowę
      return { ...next, projects: next.projects.map((p, i) => (i === next.current ? s.restore(p, history.current[picked]) : p)) };
    });
  };

  const resize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const next = Math.min(420, Math.max(180, e.clientX - 72));
    setWidth(next);
    localStorage.setItem('channels', String(next));
  };

  return (
    <div
      className="app"
      onContextMenu={(e) => {
        // zostaje systemowe menu w polach tekstowych i przy zaznaczeniu
        if (!(e.target as Element).closest('input, textarea') && !window.getSelection()?.toString()) e.preventDefault();
      }}
    >
      <nav className="rail">
        {state.projects.map((p, i) => (
          <button
            key={p.config.folder}
            className={i === state.current ? 'server active' : 'server'}
            style={{ '--color': s.ROLE_COLORS[i % s.ROLE_COLORS.length] } as React.CSSProperties}
            title={`${s.folderName(p.config.folder)}\n${p.config.folder}`}
            onClick={() => setState({ ...state, current: i })}
            onContextMenu={(e) => openMenu(e, projectMenu(i))}
          >
            <span>{s.folderName(p.config.folder).slice(0, 2)}</span>
            {s.runningIds({ projects: [p], current: 0 }).length > 0 && <i className="dot busy" />}
          </button>
        ))}
        <button className="server add" title="Dodaj projekt" onClick={addProject}>
          <span>+</span>
        </button>
      </nav>
      <div className="channels" style={{ width }}>
        <button className="project" onClick={(e) => openMenu(e, projectMenu(state.current))} onContextMenu={(e) => openMenu(e, projectMenu(state.current))}>
          {s.folderName(folder)}
        </button>
        {CHANNELS.map((name) => (
          <button
            key={name}
            className={project.channel === name ? 'channel active' : 'channel'}
            onClick={() => update(folder, (p) => ({ ...p, channel: name }))}
          >
            <span className="hash">#</span>
            {name}
          </button>
        ))}
        <div className="resize" onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={resize} />
      </div>
      <Chat project={project} send={send} stopAll={() => update(folder, (p) => s.stopAll(p, Date.now()))} />
      <Team
        project={project}
        accounts={accounts}
        change={change(folder)}
        select={(name) => update(folder, (p) => ({ ...p, selected: name }))}
        openMenu={openMenu}
        editRole={setRole}
      />
      {menu && <Menu menu={menu} close={closeMenu} />}
      {role && <RoleWindow draft={role} config={project.config} change={change(folder)} close={() => setRole(undefined)} />}
    </div>
  );
}
