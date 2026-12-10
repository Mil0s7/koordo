import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Board, BOARDS, channelName } from './Board.tsx';
import { Chat } from './Chat.tsx';
import { Face } from './Face.tsx';
import { lang, t } from './i18n.ts';
import * as remote from './remote.ts';
import { Settings } from './Settings.tsx';
import { Menu, type Item, type MenuState } from './Menu.tsx';
import { addAgentItems, RoleWindow, Team, type RoleDraft } from './Team.tsx';
import * as s from './state.ts';
import { Usage } from './Usage.tsx';

const CHANNELS = ['general', ...Object.keys(BOARDS)];
// numery uruchomień nie mogą się powtórzyć po przeładowaniu okna w trybie dev
let lastRun = Date.now();

export function App() {
  const [state, setState] = useState<s.State>();
  const account = remote.useRemote();
  const [accounts, setAccounts] = useState<s.Accounts>({});
  const [menu, setMenu] = useState<MenuState>();
  const [servers, setServers] = useState<s.Server[]>([]);
  const [role, setRole] = useState<RoleDraft>();
  const [settings, setSettings] = useState(false);
  // karty usług otwarte w czacie, osobno dla każdego projektu
  const [cards, setCards] = useState<Record<string, { cloud?: boolean; github?: boolean; supabase?: boolean }>>({});
  const card = (dir: string, kind: 'cloud' | 'github' | 'supabase', open: boolean) => setCards((c) => ({ ...c, [dir]: { ...c[dir], [kind]: open } }));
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

  // praca zdalna: raz przy starcie, a potem przeglądarka dostaje świeży stan po każdej zmianie
  useEffect(() => {
    void remote.init();
  }, []);
  useEffect(() => {
    if (!state) return;
    remote.setSource(() => s.snapshot(state));
    remote.changed();
  }, [state]);

  useEffect(() => {
    const unlisten = listen<s.AgentEvent>('agent', (e) => setState((st) => st && s.applyEvent(st, e.payload, Date.now())));
    unlisten.then(async () => {
      const { projects, error } = await invoke<{ projects: s.Config[]; error?: string }>('load', { lang });
      broken.current = !!error;
      saved.current = JSON.stringify(projects);
      let problem = '';
      try {
        const text = await invoke<string | null>('load_history');
        history.current = text ? JSON.parse(text) : {};
      } catch (e) {
        historyBroken.current = true;
        problem = t(`Could not load the history (${e}). Fix or delete historia.json; I will not overwrite it.`, `Nie wczytałem historii (${e}). Popraw lub usuń historia.json; nie nadpiszę go.`);
      }
      let first = projects.map((c) => s.restore(s.newProject(c), history.current[c.folder]));
      if (problem && first.length) first = [s.say(first[0], 'koordo', s.RED, problem, Date.now()), ...first.slice(1)];
      if (error) first = [s.say(first[0], 'koordo', s.RED, `${error}\n\n${t('Fix the file and start again; I will not overwrite it.', 'Popraw plik i uruchom ponownie; nie nadpiszę go.')}`, Date.now()), ...first.slice(1)];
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
    const keys = state.projects.flatMap((p) => [p.posts, p.notes, p.selected, Object.values(p.chats).map((c) => c.session).join()]);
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
      update(projects[state.current].folder, (p) => s.say(p, 'koordo', s.RED, String(error), Date.now())),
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

  /** Uruchamia agenta: na Twoją wiadomość, na zlecenie albo z raportem. */
  const launch = (p: s.Project, agent: s.Agent, text: string, extra: Partial<s.Chat>, post?: [string, string, string], order?: s.Order, images: string[] = []) => {
    const folder = p.config.folder;
    const chat = p.chats[agent.name];
    const run = ++lastRun;
    // praca programisty idzie potem do sprawdzeń; recenzent dostaje świeżą rozmowę, bez tłumaczeń autora
    const job = order?.job ?? (s.isRole(agent.role, 'programmer') && !order?.report ? { task: text, author: agent.name, boss: extra.boss, left: extra.left ?? 0, round: 0 } : undefined);
    const session = job?.review ? undefined : chat?.session;
    const instructions = (p.config.roles.find((r) => r.name === agent.role)?.instructions ?? '') + s.briefing(p.config, agent.name);
    update(folder, (now) => {
      let next = { ...now, queue: now.queue.filter((o) => o !== order) };
      if (post) {
        next = s.say(next, ...post, Date.now());
        // czas pracy należy do odpowiedzi, nie do zlecenia
        next.posts[next.posts.length - 1].took = undefined;
        if (images.length) next.posts[next.posts.length - 1].images = images;
      }
      return { ...next, chats: { ...next.chats, [agent.name]: { session, run, steps: [], started: Date.now(), ...extra, job } } };
    });
    // foldery do odczytu otwierają tylko Twoje wiadomości, nigdy zlecenia agentów
    const dirs = s.mentionedFolders(p.posts, order && !order.mine ? '' : text);
    invoke('send', { run, folder, agent, instructions, prompt: s.withImages(s.forAgent(text), images) + s.remind(p.config, agent.name), session, mcp: p.config.mcp, dirs }).catch((error) => {
      const now = Date.now();
      setState((st) => st && s.applyEvent(s.applyEvent(st, { run, kind: 'error', data: String(error) }, now), { run, kind: 'done' }, now));
    });
  };

  // zlecenia i raporty ruszają, gdy adresat jest wolny
  useEffect(() => {
    for (const p of state?.projects ?? []) {
      const order = p.queue.find((o) => p.chats[o.to]?.run === undefined);
      if (!order) continue;
      const agent = p.config.agents.find((a) => a.name === order.to);
      if (!agent) {
        update(p.config.folder, (now) => ({ ...now, queue: now.queue.filter((o) => o !== order) }));
        continue;
      }
      // Twoja wiadomość jest już na czacie i nie ma zleceniodawcy
      if (order.mine) {
        launch(p, agent, order.text, { left: order.left }, undefined, order, order.images);
        continue;
      }
      const post: [string, string, string] | undefined = order.report
        ? undefined
        : [order.from, s.agentColor(p.config, order.from), `@${order.to} ${order.text}`];
      launch(p, agent, order.text, { left: order.left, boss: order.report ? undefined : order.from }, post, order);
    }
  }, [state]);

  // po pushu z karty śledzimy testy GitHuba, także gdy karta już zniknęła
  useEffect(() => {
    const pushed = (e: Event) => {
      const { folder, sha, title } = (e as CustomEvent<{ folder: string; sha: string; title: string }>).detail;
      // wysłane zmiany mają już swój opis w historii
      const done = `✓ GitHub: ${t(`sent “${title}”`, `wysłane „${title}”`)}`;
      update(folder, (p) => ({ ...s.say(p, 'koordo', s.YELLOW, done, Date.now()), commits: [], ready: p.ready?.filter((kind) => kind !== 'github' && !(p.auto && kind === 'cloud')), ci: { sha, since: Date.now() } }));
    };
    window.addEventListener('pushed', pushed);
    // Cloudflare podłączony w panelu; następny krok to wysyłka, więc od razu karta GitHub
    const connected = (event: Event) => {
      const { folder } = (event as CustomEvent<{ folder: string }>).detail;
      update(folder, (p) => ({ ...p, auto: true }));
      card(folder, 'github', true);
    };
    window.addEventListener('connected', connected);
    // ręczne wdrożenie też zostawia ślad na czacie, jak wysyłka
    const deployed = (event: Event) => {
      const { folder } = (event as CustomEvent<{ folder: string }>).detail;
      update(folder, (p) => ({ ...s.say(p, 'koordo', s.YELLOW, `✓ Cloudflare: ${t('deployed', 'wdrożone')}`, Date.now()), ready: p.ready?.filter((kind) => kind !== 'cloud') }));
    };
    window.addEventListener('deployed', deployed);
    // projekt Supabase wybrany albo założony na karcie
    const linked = (event: Event) => {
      const { folder, name, created } = (event as CustomEvent<{ folder: string; name: string; created: boolean }>).detail;
      // połączenie włącza agentom narzędzia Supabase dla tego jednego projektu (wyłączysz w pasku bocznym)
      update(folder, (p) => ({
        ...s.say(p, 'koordo', s.YELLOW, `✓ Supabase: ${created ? t('created and connected', 'założono i połączono') : t('connected', 'połączono')} “${name}”`, Date.now()),
        config: { ...p.config, mcp: [...new Set([...p.config.mcp, 'supabase'])] },
      }));
    };
    window.addEventListener('supabase-linked', linked);
    return () => {
      window.removeEventListener('supabase-linked', linked);
      window.removeEventListener('pushed', pushed);
      window.removeEventListener('connected', connected);
      window.removeEventListener('deployed', deployed);
    };
  }, [update]);
  const pushes = JSON.stringify(state?.projects.flatMap((p) => (p.ci ? [[p.config.folder, p.ci.sha]] : [])) ?? []);
  // po nieudanym budowaniu odpowiedź trwa długo (sprawdzenia na miejscu), więc nie pytamy drugi raz
  const asking = useRef(new Set<string>());
  useEffect(() => {
    const list = JSON.parse(pushes) as [string, string][];
    if (!list.length) return;
    const timer = setInterval(() => {
      for (const [folder, sha] of list) {
        if (asking.current.has(sha)) continue;
        asking.current.add(sha);
        invoke<s.Ci>('github_ci', { folder, sha })
          // brak sieci nie kończy śledzenia, tylko limit czasu
          .catch((): s.Ci => ({ state: 'running', name: '', url: '', log: '' }))
          .then((result) => {
            asking.current.delete(sha);
            update(folder, (p) => s.ciResult(p, sha, result, Date.now()));
            // karta z przyciskiem „Wyślij” czeka na poprawkę
            if (result.state === 'failed') card(folder, 'github', true);
          });
      }
    }, 10_000);
    return () => clearInterval(timer);
  }, [pushes]);

  const verifying = useRef(new Set<number>());
  useEffect(() => {
    for (const p of state?.projects ?? []) {
      const { folder } = p.config;
      const check = p.checking;
      if (!check || verifying.current.has(check.run)) continue;
      verifying.current.add(check.run);
      invoke<s.Verified>('verify', { folder, run: check.run, since: check.since })
        .catch((error) => ({ files: ['?'], checks: [], note: String(error) }))
        .then((result) => update(folder, (now) => s.checked(now, check.run, result, Date.now())));
    }
  }, [state]);

  const folders = JSON.stringify(state?.projects.map((p) => p.config.folder) ?? []);
  const readServers = useCallback(() => void invoke<s.Server[]>('server_status', { folders: JSON.parse(folders) }).then(setServers), [folders]);
  useEffect(() => {
    readServers();
    const timer = setInterval(readServers, 2000);
    return () => clearInterval(timer);
  }, [readServers]);

  if (!state) return null;
  const project = state.projects[state.current];
  const folder = project?.config.folder;

  const openMenu = (e: React.MouseEvent, items: MenuState['items']) => {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, items });
  };

  const change = (target: string) => (config: s.Config) =>
    update(target, (p) => {
      const problem = s.checkConfig(config);
      return problem ? s.say(p, 'koordo', s.RED, problem, Date.now()) : s.changeConfig(p, config);
    });

  const send = (typed: string, images: string[] = [], chosen = project.selected) => {
    // napisane „@Nazwa …” kieruje wiadomość do tego agenta
    const { to = chosen, text } = s.addressee(project.config.agents, typed);
    const agent = project.config.agents.find((a) => a.name === to);
    if (!text && !images.length) return false;
    if (s.wantsCloud(text)) card(folder, 'cloud', true);
    if (s.wantsGithub(text)) card(folder, 'github', true);
    if (s.wantsSupabase(text)) card(folder, 'supabase', true);
    // o serwer nie prosimy agenta: koordo włącza go sam, a agent dostaje tylko resztę zadania
    if (s.wantsRun(text) && servers.some((x) => x.folder === folder)) {
      invoke('server_start', { folder })
        .catch((error) => update(folder, (p) => s.say(p, 'koordo', s.RED, String(error), Date.now())))
        .finally(readServers);
      if (!images.length && s.onlyRun(text)) {
        update(folder, (p) => s.say(p, s.ME, '#fff', text, Date.now()));
        return true;
      }
    }
    if (!agent) {
      update(folder, (p) => s.say(p, 'koordo', s.RED, t('Pick who you are writing to on the right.', 'Wybierz po prawej, do kogo piszesz.'), Date.now()));
      return false;
    }
    if (project.chats[agent.name]?.run !== undefined) {
      update(folder, (p) => s.queueMine(p, agent.name, text, images, Date.now()));
      return true;
    }
    launch(project, agent, text, { left: s.HANDOFFS }, [s.ME, '#fff', `@${agent.name} ${text}`], undefined, images);
    return true;
  };

  /** Odpowiedź na pytanie idzie do tego, kto pytał; gdy go już nie ma, do wybranego. */
  const answer = (note: s.Note, text: string) => {
    const to = project.config.agents.some((a) => a.name === note.by) ? note.by : project.selected;
    if (!send(t(`Decision on “${note.text}”: ${text}`, `Decyzja w sprawie „${note.text}”: ${text}`), [], to)) return false;
    update(folder, (p) => ({ ...p, channel: 'general', notes: p.notes.map((n) => (n.id === note.id ? { ...n, answer: text } : n)) }));
    return true;
  };

  const projectMenu = (index: number) => (): Item[] => {
    const target = state.projects[index].config;
    const open = () => setState((st) => st && { ...st, current: index });
    return [
      { label: t('Add agent', 'Dodaj agenta'), children: addAgentItems(target, accounts, (c) => (open(), change(target.folder)(c))) },
      { label: t('Add role…', 'Dodaj rolę…'), onClick: () => (open(), setRole({ name: '', instructions: '' })) },
      'sep',
      {
        label: t('Remove from the list (files stay)', 'Usuń z listy (pliki zostają)'),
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

  const rail = (
    <nav className="rail">
      {state.projects.map((p, i) => (
        <button
          key={p.config.folder}
          className={i === state.current ? 'server active' : 'server'}
          style={{ '--color': s.ROLE_COLORS[i % s.ROLE_COLORS.length] } as React.CSSProperties}
          title={`${s.folderName(p.config.folder)}\n${p.config.folder}\n${t('Right-click: add an agent or a role', 'Prawy klik: dodaj agenta lub rolę')}`}
          onClick={() => setState({ ...state, current: i })}
          onContextMenu={(e) => openMenu(e, projectMenu(i))}
        >
          <span><Face folder={p.config.folder} /></span>
          {s.runningIds({ projects: [p], current: 0 }).length > 0 ? (
            <i className="dot busy" />
          ) : (
            servers.some((x) => x.running && x.folder === p.config.folder) && <i className="dot on" />
          )}
        </button>
      ))}
      <button className="server add" title={t('Add project', 'Dodaj projekt')} onClick={addProject}>
        <span>+</span>
      </button>
      <Usage running={s.runningIds(state).length} />
      {account.config && (
        <button
          className={`account${account.state === 'online' ? ' online' : ''}`}
          title={account.email ? `${account.email}${account.state === 'online' ? ` · ${t('online', 'połączono')}` : ''}` : t('Sign in for remote work', 'Zaloguj się do pracy zdalnej')}
          aria-label={account.email ?? t('Sign in', 'Zaloguj')}
          onClick={() => setSettings(true)}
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
      <button className="gear" title={t('Settings', 'Ustawienia')} aria-label={t('Settings', 'Ustawienia')} onClick={() => setSettings(true)}>
        <svg viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="3" />
          <path d="M12 2.5l1.2 2.6 2.8-.7.7 2.8 2.9.9-1.2 2.6 2.1 2-2.1 2 1.2 2.6-2.9.9-.7 2.8-2.8-.7L12 21.5l-1.2-2.6-2.8.7-.7-2.8-2.9-.9 1.2-2.6-2.1-2 2.1-2-1.2-2.6 2.9-.9.7-2.8 2.8.7z" />
        </svg>
      </button>
    </nav>
  );

  if (!project) {
    return (
      <div className="app">
        {rail}
        <div className="channels" style={{ width }} />
        <main className="pick">
          <h2>{t('Choose your project', 'Wybierz swój projekt')}</h2>
          <p>{t('Pick a folder with your code. The team, channels and skills appear after that.', 'Wskaż folder z kodem. Zespół, kanały i skille pojawią się dopiero potem.')}</p>
          <button onClick={addProject}>{t('Add project', 'Dodaj projekt')}</button>
        </main>
        <aside className="team" />
        {menu && <Menu menu={menu} close={closeMenu} />}
        {settings && <Settings busy={false} close={() => setSettings(false)} />}
      </div>
    );
  }
  const open = project.notes.filter((n) => n.kind === 'decision' && !n.answer).length;
  return (
    <div
      className="app"
      // plik upuszczony obok czatu otworzyłby się zamiast aplikacji
      onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
      onDrop={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
      onContextMenu={(e) => {
        // zostaje systemowe menu w polach tekstowych i przy zaznaczeniu
        if (!(e.target as Element).closest('input, textarea') && !window.getSelection()?.toString()) e.preventDefault();
      }}
    >
      {rail}
      <div className="channels" style={{ width }}>
        <button className="project" onClick={(e) => openMenu(e, projectMenu(state.current))} onContextMenu={(e) => openMenu(e, projectMenu(state.current))}>
          <i className="tile" style={{ '--color': s.ROLE_COLORS[state.current % s.ROLE_COLORS.length] } as React.CSSProperties}>
            <Face folder={folder} />
          </i>
          {s.folderName(folder)}
        </button>
        {CHANNELS.map((name) => (
          <button
            key={name}
            className={project.channel === name ? 'channel active' : 'channel'}
            onClick={() => update(folder, (p) => ({ ...p, channel: name }))}
          >
            <span className="hash">#</span>
            {channelName(name)}
            {name === 'decisions' && open > 0 && <i className="count">{open}</i>}
          </button>
        ))}
        <div className="resize" onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={resize} />
      </div>
      {/* czat zostaje w tle, żeby nie zgubić wpisanego tekstu */}
      <Chat openCard={(kind) => card(folder, kind, true)} dismissReady={() => update(folder, (p) => ({ ...p, ready: undefined }))} cards={cards[folder] ?? {}} closeCard={(kind) => card(folder, kind, false)} server={servers.find((x) => x.folder === folder)} stopServer={() => invoke('server_stop', { folder }).finally(readServers)} project={project} folders={state.projects.map((p) => p.config.folder)} hidden={project.channel !== 'general'} send={send} select={(name) => update(folder, (p) => ({ ...p, selected: name }))} stopAll={() => update(folder, (p) => s.stopAll(p, Date.now()))} />
      {project.channel !== 'general' && (
        <Board
          project={project}
          channel={project.channel}
          change={(notes) => update(folder, (p) => ({ ...p, notes }))}
          answer={answer}
          openMenu={openMenu}
        />
      )}
      <Team
        openCard={(kind) => {
          card(folder, kind, true);
          // karta mieszka w #ogólny
          update(folder, (p) => ({ ...p, channel: 'general' }));
        }}
        project={project}
        server={servers.find((x) => x.folder === folder)}
        toggleServer={(running) =>
          invoke(running ? 'server_stop' : 'server_start', { folder })
            .catch((error) => update(folder, (p) => s.say(p, 'koordo', s.RED, String(error), Date.now())))
            .finally(readServers)
        }
        accounts={accounts}
        change={change(folder)}
        select={(name) => update(folder, (p) => ({ ...p, selected: name }))}
        openMenu={openMenu}
        editRole={setRole}
      />
      {menu && <Menu menu={menu} close={closeMenu} />}
      {settings && (
        <Settings busy={s.runningIds(state).length > 0 || state.projects.some((p) => p.checking || p.queue.length > 0)} close={() => setSettings(false)} />
      )}
      {role && <RoleWindow draft={role} config={project.config} change={change(folder)} close={() => setRole(undefined)} />}
    </div>
  );
}
