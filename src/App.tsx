import { invoke } from './invoke.ts';
import { observeEvent } from './chatInsights.ts';
import { listen } from '@tauri-apps/api/event';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AddProject } from './AddProject.tsx';
import { enabledEditor, projectEditors } from './editors.ts';
import type { Card } from './ServiceCard.tsx';
import { BOARDS } from './Board.tsx';
import { Channels } from './Channels.tsx';
import { AskReports } from './ReportConsent.tsx';
import { WhatsNew } from './WhatsNew.tsx';
import { hasFiles } from './drop.ts';
import { flowOf } from './flow.ts';
import { LANGS, lang, switchLang, t } from './i18n.ts';
import { Panes } from './Panes.tsx';
import { logged } from './Terminal.tsx';
import type { Lan } from './Phone.tsx';
import { Rail } from './Rail.tsx';
import * as remote from './remote.ts';
import { sender } from './send.ts';
import { Settings } from './Settings.tsx';
import { loginAsked } from './SupabaseLogin.tsx';
import { mailAsked } from './SupabaseMail.tsx';
import { awaitDns, useDnsWait } from './dnsWait.ts';
import { Menu, type Item, type MenuState, under } from './Menu.tsx';
import { learnTask, memoryBusy } from './memory.ts';
import { MergeBoard } from './ProjectMerge.tsx';
import { cancelBranch } from './branchStart.ts';
import { addAgentItems, cardOf, chosenServices, RoleWindow, StartWindow, Team, type RoleDraft } from './Team.tsx';
import { GallerySource, prefill } from './Chat.tsx';
import { STARTERS, starterBrief } from './state/starters.ts';
import { askFirst, offerUndo, Removals } from './Removals.tsx';
import * as s from './state.ts';
import { useSentryWatch } from './sentryWatch.ts';
import { useAppEvents } from './useAppEvents.ts';
import { useClis } from './useClis.ts';
import { useLayout } from './useLayout.ts';
import { trace, useWork } from './useWork.ts';
import { pump, snapshot as workSnapshot, subscribe as watchWork } from './workLog.ts';
import { observePerformance } from './workPerformance.ts';
import { act, watch, web } from './web.ts';

const CHANNELS = ['general', ...Object.keys(BOARDS)];

export function App() {
  const [state, setRaw] = useState<s.State>();
  const [source, setSource] = useState<s.Post>();
  useEffect(() => { if (source) setSource(undefined); }, [source]);
  // jedyne wejście do stanu, więc rozmowy jednego projektu nie rozjadą się z tablicami, pamięcią i MCP
  const setState = useCallback((next: s.State | ((st: s.State | undefined) => s.State | undefined)) =>
    setRaw((st) => s.shared(st, typeof next === 'function' ? next(st) : next)), []);
  const account = remote.useRemote();
  // ostatnio znane konta i modele: dzięki nim lista zespołu od razu pokazuje ładne nazwy, a świeże dane dochodzą po chwili
  const [accounts, setAccounts] = useState<s.Accounts>(() => {
    try {
      return JSON.parse(localStorage.getItem('accounts') ?? '{}') as s.Accounts;
    } catch {
      return {};
    }
  });
  const [menu, setMenu] = useState<MenuState>();
  // ile usług otwartego projektu czeka na zalogowanie (liczba przy „# ogólny”)
  const [logins, setLogins] = useState(0);
  const [servers, setServers] = useState<s.Server[]>([]);
  const [role, setRole] = useState<RoleDraft | 'workflow' | 'mcp' | 'start'>();
  // stempl, z którego powstał otwarty projekt: jego integracje są zaznaczone na starcie
  const [starterOf, setStarterOf] = useState<string>();
  const startedFrom = STARTERS.find((x) => x.id === starterOf);
  // otwarte ustawienia i strona, na której się zaczynają
  const [settings, setSettings] = useState<false | 'account' | 'friends' | 'general' | 'opencode'>(false);
  // karta telefonu: odległość od dołu okna, tuż przy ikonie
  const [phone, setPhone] = useState<number>();
  // dostęp z telefonu w tej samej sieci: adres i kod QR, gdy włączony
  const [lan, setLan] = useState<Lan>();
  const onCall = useRef<(name: string, args: unknown[]) => void>(() => {});
  // w przeglądarce folder nowego projektu wybiera się z listy z komputera
  // w przeglądarce na telefonie widać jeden ekran naraz: listę, czat albo zespół
  const [screen, setScreen] = useState<'list' | 'chat' | 'team'>('list');
  const [offline, setOffline] = useState('');
  // kto jest zalogowany na komputerze; do przeglądarki idzie sama nazwa, bez adresu e-mail
  const [host, setHost] = useState<string | null>(null);
  // okno „nowy czy istniejący projekt”
  const [adding, setAdding] = useState(false);
  // karty usług otwarte w czacie i kiedy, osobno dla każdego projektu; 0: zamknięta
  const [cards, setCards] = useState<Record<string, Partial<Record<Card, number>>>>({});
  const cardsNow = useRef(cards);
  cardsNow.current = cards;
  const card = (from: string, kind: Card, open: boolean) => {
    if (web) return;
    // wysyłka i konta należą do projektu, a nie do jego kolejnej rozmowy; tylko paczki aktualizuje się w jej kopii
    const dir = kind === 'update' || kind === 'merge' ? from : s.mainOf(from);
    // karta w schowanej rozmowie byłaby niewidoczna
    if (open) view.setFolded((all) => all.filter((x) => x !== dir));
    const set = (value: boolean) => setCards((c) => ({ ...c, [dir]: { ...c[dir], [kind]: value ? Date.now() : 0 } }));
    // otwarta wcześniej karta zostałaby wyżej w historii, więc zamykamy ją i stawiamy od nowa na dole
    if (open && cardsNow.current[dir]?.[kind]) {
      set(false);
      setTimeout(() => set(true), 0);
    } else set(open);
    if (open) setTimeout(() => document.querySelector(`[data-card="${kind}"]`)?.scrollIntoView({ block: 'nearest' }), 50);
  };
  /** Karta Supabase od razu z krokami wysyłania maili albo logowania przez GitHub i Google; `false`, gdy projekt nie używa Supabase albo system tego nie obsługuje (smtp.rs). */
  const openSteps = (folder: string, mail: boolean, social: s.Social[]) =>
    web || !navigator.userAgent.includes('Windows')
      ? Promise.resolve(false)
      : invoke<{ prepared: boolean; linked: unknown }>('supabase_linked', { folder }).then((base) => {
          if (!base.prepared && !base.linked) return false;
          if (mail) mailAsked.add(s.mainOf(folder));
          if (social.length) loginAsked.set(s.mainOf(folder), social);
          card(folder, 'supabase', true);
          return true;
        }, () => false);
  const mailRuns = useRef(new Set<number>());
  // logowanie należy do projektu, więc rusza też to, co czeka w jego innych rozmowach
  const loginDone = useCallback((from: string, service: string, connected: boolean) =>
    setState((st) => st && { ...st, projects: st.projects.map((p) => (s.mainOf(p.config.folder) === s.mainOf(from) ? s.loginDone(p, service, connected) : p)) }), []);
  // panel „Technologie” zleca aktualizację; kroki pokazuje karta w czacie
  useEffect(() => {
    const open = (e: Event) => card((e as CustomEvent<{ folder: string }>).detail.folder, 'update', true);
    window.addEventListener('tech-update', open);
    return () => window.removeEventListener('tech-update', open);
  });
  const view = useLayout();
  const { hidden, folded, width, teamWidth, setTeamWidth } = view;
  const broken = useRef(false);
  const saved = useRef('');
  const running = useRef<number[]>([]);
  const history = useRef<s.History>({});
  const written = useRef('');
  const lastPosts = useRef<unknown[]>([]);
  const historyBroken = useRef(false);
  const latest = useRef<s.State | undefined>(undefined);
  const seen = useRef(new WeakSet<object>());
  const primed = useRef(false);
  // repozytorium otwartego projektu na GitHubie: z nim pojawia się kanał #github (tylko na komputerze)
  const openProject = state?.projects[state.current];
  const repoFolder = openProject && !web ? s.mainOf(openProject.config.folder) : undefined;
  const studioFolder = openProject && enabledEditor(openProject.config.mcp, 'roblox') ? repoFolder : undefined;
  useEffect(() => {
    if (!studioFolder) return;
    const folder = studioFolder;
    let active = true;
    // A project may have its own MCP named roblox. Only start the built-in editor.
    void invoke<s.McpServer[]>('mcp_servers', { folder }).then(async servers => {
      if (!active || !projectEditors(servers, []).includes('roblox')) return;
      await invoke('roblox_open', { folder, mcp: true });
    }).catch(() => { /* The editor card reports availability and offers manual launch. */ });
    return () => { active = false; };
  }, [studioFolder]);
  const [origin, setOrigin] = useState<{ folder: string; repo: string }>();
  useEffect(() => {
    if (!repoFolder) return;
    let gone = false;
    const read = () => void invoke<string | null>('github', { folder: repoFolder }).then((repo) => !gone && setOrigin(repo ? { folder: repoFolder, repo } : undefined), () => {});
    read();
    // pierwsza wysyłka zakłada repozytorium
    window.addEventListener('pushed', read);
    return () => {
      gone = true;
      window.removeEventListener('pushed', read);
    };
  }, [repoFolder]);
  const repo = origin && origin.folder === repoFolder ? origin.repo : undefined;
  /** Kanał, który da się pokazać: #github znika bez repozytorium i w przeglądarce, a zapisany wybór zostaje. */
  const channelOf = (p: s.Project) => (BOARDS[p.channel] || (p.channel === 'github' && repo) || (p.channel === 'sentry' && !web) || (p.channel === 'terminal' && logged(servers, p.config.folder)) ? p.channel : 'general');
  const closeMenu = useCallback(() => setMenu(undefined), []);
  // rozmowy, które skończyły pracę, gdy patrzyłeś na inny projekt; znak znika po wejściu do projektu
  const [fresh, setFresh] = useState<string[]>([]);
  const here = state?.projects[state.current]?.config.folder;
  useEffect(() => {
    const same = (dir: string) => dir === here || (!web && !!here && s.mainOf(dir) === s.mainOf(here));
    if (fresh.some(same)) setFresh(fresh.filter((dir) => !same(dir)));
  }, [here, fresh]);

  /** Zmienia projekt wskazany folderem (bieżący może się zmienić w międzyczasie). */
  const update = useCallback((folder: string, change: (p: s.Project) => s.Project) => {
    // w przeglądarce wolno zmienić tylko widok; reszta należy do komputera
    const apply = web ? (p: s.Project) => (({ channel, selected }) => ({ ...p, channel, selected }))(change(p)) : change;
    setState((st) => st && { ...st, projects: st.projects.map((p) => (p.config.folder === folder ? apply(p) : p)) });
  }, []);

  /** Projekt nie ruszył: błąd w #ogólny, a pod nim karta z brakującymi programami (Install.tsx), jeśli to ich brak. */
  const notStarted = (folder: string) => (error: unknown) => {
    update(folder, (p) => ({ ...s.say(p, 'koordo', s.RED, String(error), Date.now()), channel: 'general' }));
    window.dispatchEvent(new Event('programs-needed'));
  };

  // praca zdalna: raz przy starcie, a potem przeglądarka dostaje świeży stan po każdej zmianie
  useEffect(() => {
    if (web) return;
    void remote.init((name, args) => onCall.current(name, args),
      folder => !!latest.current?.projects.some(p => p.config.folder === folder));
    // po przeładowaniu okna serwer lokalny dalej działa, więc dalej dostaje stan
    void invoke<Lan | null>('lan_current').then((link) => link && setLan(link));
  }, []);
  useEffect(() => {
    if (!state || web) return;
    const rest = { accounts, servers, lang, user: account.email?.split('@')[0] ?? null };
    remote.setSource(() => s.fit(state, rest));
    remote.changed();
    if (lan) void invoke('lan_publish', { shot: JSON.stringify({ state: s.mirror(state), ...rest }) });
  }, [state, lan, accounts, servers, account.email]);

  useEffect(() => {
    if (!web) return;
    return watch((text) => {
      const got = JSON.parse(text) as { state?: s.State; accounts: s.Accounts; servers: s.Server[]; lang: string; user: string | null };
      if (!got.state) return;
      if (got.lang !== lang) {
        localStorage.setItem('lang', got.lang);
        return location.reload();
      }
      setState((here) => s.follow(here, got.state!));
      setAccounts(got.accounts);
      setServers(got.servers);
      setHost(got.user);
    }, setOffline);
  }, []);

  // folder upuszczony na pasek projektów idzie tą samą drogą co dodanie z telefonu
  useEffect(() => {
    if (web) return;
    const unlisten = listen<string>('folder-dropped', (e) => onCall.current('add', [e.payload]));
    return () => void unlisten.then((stop) => stop());
  }, []);

  // o start poprosił agent, więc nie ma komu odebrać błędu z `server_start`
  useEffect(() => {
    if (web) return;
    const unlisten = listen<{ folder: string; error: string }>('server-failed', (e) => notStarted(e.payload.folder)(e.payload.error));
    return () => void unlisten.then((stop) => stop());
  }, []);

  useEffect(() => {
    if (web) return;
    const unlisten = listen<s.AgentEvent>('agent', (e) => {
      observeEvent(e.payload);
      if (e.payload.kind === 'text') {
        const project = latest.current?.projects.find((p) => Object.values(p.chats).some((c) => c.run === e.payload.run));
        const parsed = s.sortOut(e.payload.data, '', 0);
        if (project) trace(project.config.folder, 'parsed', { run: e.payload.run, notes: parsed.notes.map((n) => [n.kind, n.text]), orders: parsed.orders, commit: parsed.commit, blockLeftInText: /```koordo/.test(parsed.text) });
      }
      // agent zaczął ustawiać domenę sam: raz na jego pracę pokazujemy kroki
      if (e.payload.kind === 'activity' && s.mailStep(e.payload.data) && !mailRuns.current.has(e.payload.run)) {
        const { run } = e.payload;
        const project = latest.current?.projects.find((p) => Object.values(p.chats).some((c) => c.run === run));
        mailRuns.current.add(run);
        if (project) {
          const { folder } = project.config;
          // Supabase już wysyła maile, więc agentowi chodzi o coś innego (np. odbieranie poczty): rekordy zatwierdza się na karcie Resend
          void invoke<{ host: string | null } | null>('smtp_status', { folder })
            .then((mail) => !mail?.host && openSteps(folder, true, []), () => openSteps(folder, true, []))
            .then((steps) => awaitDns(folder, Object.entries(project.chats).find(([, c]) => c.run === run)![0], !steps));
        }
      }
      setState((st) => st && s.applyEvent(st, e.payload, Date.now()));
    });
    unlisten.then(async () => {
      const { projects, error } = await invoke<{ projects: s.Config[]; error?: string }>('load', { lang });
      broken.current = !!error;
      saved.current = JSON.stringify(projects);
      let problem = '';
      try {
        await invoke('oauth_migrate');
      } catch (e) {
        alert(t('Cannot secure Resend or Stripe credentials. Check the credential store of your system.', 'Nie można zabezpieczyć danych Resend lub Stripe. Sprawdź magazyn haseł systemu.', 'No se pudieron proteger las credenciales de Resend o Stripe. Revisa el almacén de credenciales del sistema.') + ' ' + String(e));
      }
      try {
        const text = await invoke<string | null>('load_history');
        history.current = text ? JSON.parse(text) : {};
      } catch (e) {
        historyBroken.current = true;
        problem = t(`Could not load the history (${e}). Fix or delete historia.json; I will not overwrite it.`, `Nie wczytałem historii (${e}). Popraw lub usuń historia.json; nie nadpiszę go.`, `No se pudo cargar el historial (${e}). Arregla o borra historia.json; no lo voy a sobrescribir.`);
      }
      // przerwana praca rusza sama od miejsca, w którym stanęła (sesje agentów, nie od zera); ślad zostaje w czacie jako wpis bez przycisku
      let first = s.joined(projects.map((c) => s.unpause(s.restore(s.newProject(c), history.current[c.folder]))));
      if (problem && first.length) first = [s.say(first[0], 'koordo', s.RED, problem, Date.now()), ...first.slice(1)];
      if (error) first = [s.say(first[0], 'koordo', s.RED, `${error}\n\n${t('Fix the file and start again; I will not overwrite it.', 'Popraw plik i uruchom ponownie; nie nadpiszę go.', 'Arregla el archivo y vuelve a empezar; no lo voy a sobrescribir.')}`, Date.now()), ...first.slice(1)];
      // wczytana historia nie jest nowa: po przeładowaniu w trybie deweloperskim trafiała do logu jeszcze raz
      primed.current = false;
      setState({ projects: first, current: 0 });
    });
    const check = (tool: s.Tool) =>
      invoke<s.Account>('account', { tool }).then((account) =>
        setAccounts((a) => {
          const next = { ...a, [tool]: account };
          localStorage.setItem('accounts', JSON.stringify(next));
          return next;
        }),
      );
    s.TOOLS.forEach(check);
    // Ollamę i llama-server uruchamia się obok działającego Koordo, a logowanie odbywa się w terminalu lub przeglądarce
    const local = () => {
      const known = JSON.parse(localStorage.getItem('accounts') ?? '{}') as s.Accounts;
      // lista modeli OpenCode pobrana bez internetu nie ma modeli z konta, więc pytamy o nią jeszcze raz
      const partial = (tool: s.Tool) => !!latest.current?.projects.some((p) => p.config.agents.some((a) => a.tool === tool && s.modelGone(a, known[tool])));
      s.TOOLS.filter((tool) => tool === 'ollama' || tool === 'llamacpp' || !known[tool]?.loggedIn || partial(tool)).forEach(check);
    };
    window.addEventListener('focus', local);
    window.addEventListener('online', local);
    return () => {
      window.removeEventListener('focus', local);
      window.removeEventListener('online', local);
      void unlisten.then((stop) => stop());
    };
  }, []);

  const { clis, checkClis, recheckAgent, updating, waiting, updateCli, installing, pendingStarts } = useClis({ latest, setAccounts });

  // zapis ustawień po każdej zmianie i zatrzymanie agentów, którzy zniknęli ze stanu
  useEffect(() => {
    if (!state || web) return;
    const ids = s.runningIds(state);
    const gone = running.current.filter((id) => !ids.includes(id));
    for (const id of gone) {
      pendingStarts.current.delete(id);
      cancelBranch(id);
    }
    for (const run of gone) observeEvent({ run, kind: 'interrupted' });
    if (gone.length) invoke('stop', { ids: gone });
    running.current = ids;

    // historia: serializujemy tylko, gdy zmieniły się wiadomości, sesje lub wybrany agent
    const keys = state.projects.flatMap((p) => [p.posts, p.title, p.notes, p.memory, p.selected, p.solo, p.ask, p.fresh, p.asking, p.queue, p.checking, p.unproven, p.merge, p.batch, p.ci, p.ready, p.paused, Object.values(p.chats).map((c) => `${c.session}:${c.run}`).join()]);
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
    if (!ready || web) return;
    setState((st) => {
      const projects = st!.projects.map((p) => {
        const config = s.dropWrongEfforts(p.config, accounts);
        return config === p.config ? p : { ...p, config };
      });
      return { ...st!, projects };
    });
  }, [accounts, ready]);

  const launch = useWork({ state, setState, update, accounts, card, latest, installing, pendingStarts });
  useDnsWait(update, card);
  // kolejne rozmowy projektu mają to samo Sentry, więc karta otwiera się tylko w głównej
  useSentryWatch(state?.projects.map((p) => p.config.folder).filter(s.isMain) ?? [], card);
  useAppEvents({ setState, update, setAccounts, setSettings, card, loginDone, latest });

  const flows = useRef<Record<string, string>>({});
  // flow log: new messages (not the agents' own, the backend logs those raw) and every order entering the queue
  useEffect(() => {
    latest.current = state;
    if (!state || web) return;
    const log = primed.current;
    primed.current = true;
    for (const p of state.projects) {
      const { folder } = p.config;
      const flow = flowOf(p);
      const now = JSON.stringify(flow);
      if (flows.current[folder] !== now) {
        flows.current[folder] = now;
        if (log) trace(folder, 'flow', flow);
      }
      const agents = p.config.agents.map((a) => a.name);
      for (const post of p.posts) {
        const token = post[s.livePost];
        if (!token || seen.current.has(token)) continue;
        seen.current.add(token);
        if (log && !agents.includes(post.author)) trace(folder, 'post', { author: post.author, text: post.text, filed: post.filed });
      }
      for (const o of p.queue) {
        if (seen.current.has(o)) continue;
        seen.current.add(o);
        if (log) trace(folder, 'queued', { from: o.from, to: o.to, text: o.text, report: !!o.report, mine: !!o.mine, review: !!o.job?.review, round: o.job?.round, left: o.left });
      }
    }
  }, [state]);

  const folders = JSON.stringify(state?.projects.map((p) => p.config.folder) ?? []);
  const { performanceOwner } = useSyncExternalStore(watchWork, workSnapshot);
  const measuredFolder = state?.projects[state.current]?.config.folder;
  useEffect(() => {
    if (!web && performanceOwner && measuredFolder) return observePerformance(performanceOwner, measuredFolder, clis ?? []);
  }, [performanceOwner, measuredFolder, clis]);
  // a tester's shared work; does nothing without consent
  useEffect(() => {
    if (web) return;
    const send = () => void pump(JSON.parse(folders));
    send();
    const timer = setInterval(send, 5000);
    return () => clearInterval(timer);
  }, [folders]);
  const readServers = useCallback(() => void invoke<s.Server[]>('server_status', { folders: JSON.parse(folders) }).then(setServers), [folders]);
  useEffect(() => {
    if (web) return;
    readServers();
    const timer = setInterval(readServers, 2000);
    return () => clearInterval(timer);
  }, [readServers]);

  // stałe, bo trafia do każdej wiadomości na czacie; przed wczesnym wyjściem, jak każdy hook
  const openMenu = useCallback((e: React.MouseEvent, items: MenuState['items']) => {
    e.preventDefault();
    // przycisk otwiera menu pod sobą (także z klawiatury), prawy przycisk myszy przy kursorze
    setMenu({ ...(e.type === 'click' ? under(e.currentTarget) : { x: e.clientX, y: e.clientY }), items });
  }, []);

  if (!state) return web ? <p className="offline">{offline || t('Connecting…', 'Łączę…', 'Conectando…')}</p> : null;
  const project = state.projects[state.current];
  const folder = project?.config.folder;

  const desktopOnly = () => alert(t('This works only on the computer.', 'To działa tylko na komputerze.', 'Esto solo funciona en el equipo.'));

  const change = (target: string) => (config: s.Config) => {
    if (web) return desktopOnly();
    update(target, (p) => {
      const problem = s.checkConfig(config);
      return problem ? s.say(p, 'koordo', s.RED, problem, Date.now()) : s.changeConfig(p, config);
    });
  };

  // okno ról zamyka się dopiero po udanym zapisie, więc zapisuje samo; stan zmienia się potem jak przy każdej innej zmianie
  const saveRoles = async (config: s.Config) => {
    if (web) throw t('This works only on the computer.', 'To działa tylko na komputerze.', 'Esto solo funciona en el equipo.');
    await invoke('save', { projects: state.projects.map((p) => (p.config.folder === folder ? s.changeConfig(p, config) : p).config) });
    change(folder!)(config);
  };

  const { sendTo, answerIn, runNote, handover } = sender({ update, card, servers, readServers, notStarted, openSteps, launch });

  const stopAll = (target: string) => (web ? void act('stop', target) : (trace(target, 'stopped', { by: 'user' }), update(target, (p) => s.stopAll(p, Date.now()))));
  const applyNotes = (target: string, change: s.NoteChange) => {
    const apply = (p: s.Project) => ({ ...p, notes: s.changeNotes(p.notes, change) });
    if (web) return desktopOnly();
    update(target, apply);
  };
  const setNotes = (target: string, notes: s.Note[]) => applyNotes(target, s.noteChange(state.projects.find((p) => p.config.folder === target)?.notes ?? [], notes));
  const dismiss = (target: string) => (web ? void act('dismiss', target) : update(target, (p) => ({ ...p, ready: undefined })));
  const remove = (index: number) => {
    if (web) return desktopOnly();
    const target = state.projects[index].config.folder;
    const gone = s.isMain(target) ? s.chatsOf(state.projects, target) : [state.projects[index]];
    const name = s.fullName(state.projects[index]);
    const go = () => setState((st) => st && s.removeProject(st, st.projects.findIndex((p) => p.config.folder === target)));
    if (gone.some((p) => s.look(p).busy)) return askFirst({
      title: t(`Remove “${name}” from the list?`, `Usunąć „${name}” z listy?`, `¿Quitar “${name}” de la lista?`),
      text: <>
        <p className="loss">{t('Agents are working here. Their work will be stopped.', 'Pracują tu agenci. Ich praca zostanie przerwana.', 'Hay agentes trabajando aquí. Su trabajo se detendrá.')}</p>
        <p className="kept">{t('The project files will stay unchanged.', 'Pliki projektu pozostaną bez zmian.', 'Los archivos del proyecto no cambiarán.')}</p>
      </>,
      go: t('Remove from the list', 'Usuń z listy', 'Quitar de la lista'),
      onGo: go,
    });
    go();
    offerUndo(t(`“${name}” removed from the list`, `Usunięto z listy: ${name}`, `“${name}” quitado de la lista`), () => setState((st) => st && s.returnProjects(st, state, index)));
  };
  const removeAgent = (target: string) => (name: string) => {
    if (web) return desktopOnly();
    const before = latest.current!.projects.find((p) => p.config.folder === target)!;
    const agent = before.config.agents.find((a) => a.name === name);
    if (!agent) return;
    const go = () => update(target, (p) => s.changeConfig(p, { ...p.config, agents: p.config.agents.filter((a) => a.name !== name) }));
    if (s.occupied(before, name)) return askFirst({
      title: t(`Remove ${name} from the team?`, `Usunąć agenta ${name} z zespołu?`, `¿Quitar a ${name} del equipo?`),
      text: <>
        <p className="loss">{t('This agent is working or has tasks waiting. That work will be stopped.', 'Ten agent pracuje albo ma czekające zadania. Ta praca zostanie przerwana.', 'Este agente está trabajando o tiene tareas pendientes. Ese trabajo se detendrá.')}</p>
        <p className="kept">{t('Messages and project files will stay unchanged.', 'Wiadomości i pliki projektu pozostaną bez zmian.', 'Los mensajes y los archivos del proyecto no cambiarán.')}</p>
      </>,
      go: t('Remove from the team', 'Usuń z zespołu', 'Quitar del equipo'),
      onGo: go,
    });
    go();
    offerUndo(t(`${name} removed from the team`, `Usunięto z zespołu: ${name}`, `${name} quitado del equipo`), () => update(target, (p) => s.returnAgent(p, before, agent)));
  };
  const move = (from: number, to: number) => (web ? desktopOnly() : setState((st) => st && s.moveProject(st, from, to)));

  const projectMenu = (index: number) => (): Item[] => {
    const target = state.projects[index].config;
    const open = () => setState((st) => st && { ...st, current: index });
    // pamięć jest jedna dla wszystkich rozmów projektu
    const main = state.projects.find((p) => p.config.folder === s.mainOf(target.folder));
    const on = !!main?.memory?.enabled;
    return [
      { label: t('Open project folder', 'Otwórz folder projektu', 'Abrir la carpeta del proyecto'), onClick: () => invoke('open_folder', { folder: target.folder }).catch((error) => update(target.folder, (p) => s.say(p, 'koordo', s.RED, String(error), Date.now()))) },
      'sep',
      { label: t('Add agent', 'Dodaj agenta', 'Añadir agente'), children: addAgentItems(target, accounts, (c) => (open(), change(target.folder)(c))) },
      { label: t('Add role…', 'Dodaj rolę…', 'Añadir rol…'), onClick: () => (open(), setRole({ name: '', instructions: '' })) },
      ...(main && !web ? [{
        label: t('Project memory', 'Pamięć projektu', 'Memoria del proyecto'), checked: on, children: [
          { label: on ? t('Turn off (files stay)', 'Wyłącz (pliki zostają)', 'Desactivar (los archivos se quedan)') : t('Turn on: .md files in the project, excerpts for agents', 'Włącz: pliki .md w projekcie, fragmenty dla agentów', 'Activar: archivos .md en el proyecto, extractos para los agentes'),
            onClick: () => update(main.config.folder, (p) => ({ ...p, memory: { links: [], ...p.memory, enabled: !on } })) },
          ...(on ? [{ label: t('Sync now', 'Synchronizuj teraz', 'Sincronizar ahora'), disabled: memoryBusy(main), onClick: () => void window.dispatchEvent(new CustomEvent('memory-sync', { detail: main.config.folder })) },
            { label: t('Learn the project (one task for an agent)', 'Poznaj projekt (jedno zadanie dla agenta)', 'Conocer el proyecto (una tarea para un agente)'), disabled: memoryBusy(main),
              onClick: () => (setState((st) => st && { ...st, current: st.projects.findIndex((p) => p.config.folder === main.config.folder) }), sendTo(main, learnTask(), [], main.solo ? main.selected : s.starter(main.config))) }] : []),
        ],
      }] : []),
      'sep',
      {
        label: t('Remove from the list (files stay)', 'Usuń z listy (pliki zostają)', 'Quitar de la lista (los archivos se quedan)'),
        color: s.RED,
        disabled: state.projects.every((p) => s.mainOf(p.config.folder) === s.mainOf(target.folder)),
        onClick: () => remove(index),
      },
    ];
  };

  const addFolder = async (picked: string, chosen?: s.Config) => {
    // pierwszy projekt nie ma z czego skopiować zespołu: układa go zaplecze z programów, które tu są
    const [team, none] = state?.projects.length ? [] : await invoke<[s.Config, boolean]>('first_team');
    setState((st) => {
      if (!st) return st;
      const next = s.addProject(st, picked, team, chosen);
      if (next.projects.length === st.projects.length) return next;
      // projekt dodany ponownie dostaje swoją dawną rozmowę
      const hint = t('I found no agent program on this computer. Install at least one of them (Claude Code, Codex, OpenCode, Antigravity or Qwen Code), sign in and start Koordo again.', 'Nie znalazłem na tym komputerze żadnego programu agenta. Zainstaluj przynajmniej jeden (Claude Code, Codex, OpenCode, Antigravity albo Qwen Code), zaloguj się i uruchom Koordo ponownie.', 'No encontré ningún programa de agentes en este equipo. Instala al menos uno (Claude Code, Codex, OpenCode, Antigravity o Qwen Code), inicia sesión y vuelve a abrir Koordo.');
      return { ...next, projects: next.projects.map((p, i) => {
        if (i !== next.current) return p;
        const restored = s.restore(p, history.current[picked]);
        return none ? s.say(restored, 'koordo', s.YELLOW, hint, Date.now()) : restored;
      }) };
    });
  };

  const addWindow = adding && <AddProject current={project && { ...project.config, folder: s.mainOf(folder) }} accounts={accounts} add={(picked, chosen, fresh, starter) => void addFolder(picked, chosen).then(() => { if (fresh && !web) { setStarterOf(starter); setRole('start'); } })} close={() => setAdding(false)} />;

  // kliknięcia z przeglądarki idą tymi samymi drogami co kliknięcia w oknie (JSON zamienia „brak” na null)
  onCall.current = (name, raw) => {
    const [first, ...rest] = raw.map((x) => x ?? undefined) as any[];
    if (name === 'lang') return switchLang(LANGS.find((id) => id === first) ?? 'en');
    if (name === 'add') return void addFolder(first);
    const index = state?.projects.findIndex((p) => p.config.folder === first) ?? -1;
    const target = state?.projects[index];
    if (!target) return;
    if (name === 'send') sendTo(target, rest[0], rest[1], rest[2], rest[3], rest[4]);
    else if (name === 'handover') handover(target);
    else if (name === 'mode') {
      const [solo, selected, model] = rest;
      const agent = target.config.agents.find(a => a.name === selected);
      if (!agent || typeof solo !== 'boolean') return;
      if (model && !accounts[agent.tool]?.models.some(m => m.id === model)) return;
      const { name, tool, effort } = s.switchModel(accounts, agent, model ?? agent.model);
      const choice = typeof model === 'string' ? { name, tool, effort, model } : undefined;
      update(first, p => ({ ...p, selected, solo: solo ? { choice } : undefined }));
    } else if (name === 'answer') {
      const note = target.notes.find((n) => n.id === rest[0]);
      if (note) answerIn(target, note, rest[1]);
    } else if (name === 'dismiss') dismiss(first);
    else if (name === 'stop') update(first, (p) => s.stopAll(p, Date.now()));
  };

  // rozmowy obok siebie, dopóki ich nie schowasz; telefon mieści jedną
  const chats = project ? s.chatsOf(state.projects, folder) : [];
  const shown = web ? [project] : chats.filter((p) => p === project || !folded.includes(p.config.folder));
  const channels = [...CHANNELS, ...(project && logged(servers, folder) ? ['terminal'] : []), ...(repo ? ['github'] : []), ...(web ? [] : ['sentry'])];
  const agentsBusy = state.projects.some((p) => s.look(p).busy);
  const showChat = () => setScreen('chat');
  const rail = <Rail state={state} project={project} folded={folded} setState={setState} update={update} servers={servers} menu={menu} openMenu={openMenu} projectMenu={projectMenu} move={move} fresh={fresh} setFresh={setFresh} addProject={() => setAdding(true)} lan={lan} setLan={setLan} phone={phone} setPhone={setPhone} setSettings={setSettings} clis={clis} updating={updating} waiting={waiting} updateCli={updateCli} account={account} host={host} showChat={showChat} />;

  if (!project) {
    return (
      <div className="app">
        {rail}
        <div className="channels" style={{ width }} />
        <main className="pick">
          <h2>{t('Choose your project', 'Wybierz swój projekt', 'Elige tu proyecto')}</h2>
          <p>{t('Pick a folder with your code. The team, channels and skills appear after that.', 'Wskaż folder z kodem. Zespół, kanały i skille pojawią się dopiero potem.', 'Elige una carpeta con tu código. El equipo, los canales y las skills aparecen después.')}</p>
          {!web && <button onClick={() => setAdding(true)}>{t('Add project', 'Dodaj projekt', 'Añadir proyecto')}</button>}
        </main>
        <aside className="team" />
        {menu && <Menu menu={menu} close={closeMenu} />}
        {addWindow}
        {settings && <Settings start={settings} busy={false} accounts={accounts} recheckAgent={recheckAgent} clis={clis} checkClis={checkClis} updating={updating} waiting={waiting} updateCli={updateCli} close={() => setSettings(false)} />}
      </div>
    );
  }
  const openCard = (kind: Parameters<typeof card>[1]) => {
    if (web) return desktopOnly();
    card(folder, kind, true);
    // karta mieszka w #ogólny; konta i wysyłka zawsze w głównej rozmowie
    update(kind === 'merge' ? folder : s.mainOf(folder), (p) => ({ ...p, channel: 'general' }));
  };
  return (
    <div
      className={`app${web ? ` phone-view on-${screen}` : ''}${hidden.map((side) => ` no-${side}`).join('')}`}
      // plik upuszczony obok czatu otworzyłby się zamiast aplikacji
      onDragOver={(e) => hasFiles(e.dataTransfer) && e.preventDefault()}
      onDrop={(e) => hasFiles(e.dataTransfer) && e.preventDefault()}
      onContextMenu={(e) => {
        // zostaje systemowe menu w polach tekstowych i przy zaznaczeniu
        if (!(e.target as Element).closest('input, textarea') && !window.getSelection()?.toString()) e.preventDefault();
      }}
    >
      {rail}
      <Channels chats={chats} shown={shown} view={view} setState={setState} forget={(dir) => delete history.current[dir]} selectChat={(dir) => {
        showChat();
        view.setFolded((all) => s.onlyChat(all, chats.map((p) => p.config.folder), dir));
        setState((st) => {
          if (!st) return st;
          const current = st.projects.findIndex((p) => p.config.folder === dir);
          if (current < 0) return st;
          return { ...st, current, projects: st.projects.map((p, i) => i === current ? { ...p, channel: 'general' } : p) };
        });
      }} server={logged(servers, folder)} state={state} project={project} update={update} width={width} setWidth={view.setWidth} channels={channels} channelOf={channelOf} logins={logins} openMenu={openMenu} projectMenu={projectMenu} showChat={showChat} host={host} offline={offline} />
      <MergeBoard chats={web ? [] : chats} setState={setState}>
      <GallerySource.Provider value={source}>
      <Panes state={state} project={project} setState={setState} update={update} view={view} chats={chats} shown={shown} channels={channels} channelOf={channelOf} repo={repo} accounts={accounts} servers={servers} cards={cards} card={card} loginDone={loginDone} setLogins={setLogins} openMenu={openMenu} setMenu={setMenu} handover={handover} sendTo={sendTo} answerIn={answerIn} runNote={runNote} setNotes={setNotes} dismiss={dismiss} stopAll={stopAll} />
      </GallerySource.Provider>
      {!web && !hidden.includes('right') && (
        <div className="edge">
          <div
            className="resize"
            title={t('Drag to resize, double-click to reset', 'Przeciągnij, aby zmienić szerokość; dwuklik przywraca zwykłą', 'Arrastra para cambiar el ancho; doble clic para restablecer')}
            onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
            onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && setTeamWidth(Math.min(480, Math.max(180, window.innerWidth - e.clientX)))}
            onDoubleClick={() => setTeamWidth(undefined)}
          />
        </div>
      )}
      <Team
        openAccount={() => setSettings('account')}
        chats={chats}
        showPost={(dir, post) => {
          view.setFolded(all => all.filter(item => item !== dir));
          setState(st => {
            const current = st?.projects.findIndex(p => p.config.folder === dir) ?? -1;
            if (!st || current < 0) return st;
            return { ...st, current, projects: st.projects.map((p, i) => i === current ? { ...p, channel: 'general' } : p) };
          });
          setSource(post);
        }}
        width={web ? undefined : teamWidth}
        chat={shown.length > 1 ? s.chatTitle(project) : undefined}
        openCard={openCard}
        project={project}
        server={servers.find((x) => x.folder === folder)}
        toggleServer={(running) =>
          invoke(running ? 'server_stop' : 'server_start', { folder })
            .catch(notStarted(folder))
            .finally(readServers)
        }
        accounts={accounts}
        change={change(folder)}
        removeAgent={removeAgent(folder)}
        select={(name) => update(folder, (p) => ({ ...p, selected: name }))}
        openMenu={openMenu}
        editRole={setRole}
        openPage={setRole}
      />
      </MergeBoard>
      {web && (
        <>
          <button className="back" aria-label={t('Back', 'Wstecz', 'Atrás')} onClick={() => setScreen(screen === 'team' ? 'chat' : 'list')}>←</button>
          <button className="members" aria-label={t('Team', 'Zespół', 'Equipo')} onClick={() => setScreen('team')}>👥</button>
          {offline && <p className="offline">{offline}</p>}
        </>
      )}
      <Removals />
      {!web && <AskReports />}
      {!web && <WhatsNew returning={state.projects.some((p) => p.posts.length > 0)} />}
      {menu && <Menu menu={menu} close={closeMenu} />}
      {addWindow}
      {role === 'start' && <StartWindow openAccount={() => setSettings('account')} preset={(startedFrom?.integrations ?? []).map(cardOf).filter((k): k is Card => !!k)} decided={(picked) => startedFrom && prefill(folder, starterBrief(startedFrom, chosenServices(startedFrom.integrations, picked)))} openCard={openCard} key={folder} project={project} change={change(folder)} close={() => setRole(undefined)} />}
      {role && role !== 'start' && <RoleWindow openAccount={() => setSettings('account')} openCard={openCard} open={role} config={project.config} host={project.auto} change={change(folder)} save={saveRoles} close={() => setRole(undefined)} project={web ? undefined : state.projects.find((p) => p.config.folder === s.mainOf(folder)) ?? project} />}
      {settings && (
        <Settings project={project} start={settings} busy={agentsBusy} accounts={accounts} recheckAgent={recheckAgent} clis={clis} checkClis={checkClis} updating={updating} waiting={waiting} updateCli={updateCli} close={() => setSettings(false)} />
      )}
    </div>
  );
}
