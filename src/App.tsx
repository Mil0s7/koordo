import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AddProject } from './AddProject.tsx';
import type { Card } from './ServiceCard.tsx';
import type { Site } from './GitHub.tsx';
import { ProjectMemory } from './ProjectMemory.tsx';
import { contextFor, readMemory } from './memory.ts';
import { Board, BOARDS, channelName } from './Board.tsx';
import { AskReports } from './ReportConsent.tsx';
import { WhatsNew } from './WhatsNew.tsx';
import { Avatar, Chat } from './Chat.tsx';
import { dropPaths, hasFiles } from './drop.ts';
import { Face } from './Face.tsx';
import { LANGS, lang, switchLang, t } from './i18n.ts';
import * as remote from './remote.ts';
import { Settings, UpdateToasts } from './Settings.tsx';
import { mailAsked } from './SupabaseMail.tsx';
import { Notices } from './Notices.tsx';
import { Menu, type Item, type MenuState } from './Menu.tsx';
import { addAgentItems, RoleWindow, StartWindow, Team, type RoleDraft } from './Team.tsx';
import * as s from './state.ts';
import { Issues } from './Issues.tsx';
import { Usage } from './Usage.tsx';
import { act, watch, web } from './web.ts';
import { ChannelIcon } from './ChannelIcon.tsx';

const CHANNELS = ['general', ...Object.keys(BOARDS)];
/** Zdarzenia z kart w czacie, które zmieniają stan; z przeglądarki idą do komputera. */

// numery uruchomień nie mogą się powtórzyć po przeładowaniu okna w trybie dev
let lastRun = Date.now();

/** Flow log in the project folder (`.koordo/log.jsonl`); never allowed to disturb the work. */
const trace = (folder: string, kind: string, data: unknown) => void invoke('trace', { folder, kind, data }).catch(() => {});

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
        if (e.key === 'Escape') e.currentTarget.value = name;
        if (e.key === 'Escape' || (e.key === 'Enter' && !e.nativeEvent.isComposing)) e.currentTarget.blur();
      }}
      onBlur={(e) => {
        if (e.currentTarget.value.trim() !== name) set(e.currentTarget.value);
        setEditing(false);
      }}
    />
  );
}

export function App() {
  const [state, setRaw] = useState<s.State>();
  // jedyne wejście do stanu, więc rozmowy jednego projektu nie rozjadą się z tablicami, pamięcią i MCP
  const setState = useCallback((next: s.State | ((st: s.State | undefined) => s.State | undefined)) =>
    setRaw((st) => s.shared(st, typeof next === 'function' ? next(st) : next)), []);
  // projekt przeciągany na pasku (indeks)
  const dragged = useRef<number | undefined>(undefined);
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
  // podpowiedź nad ikoną projektu w pasku po lewej
  const [tip, setTip] = useState<{ i: number; x: number; y: number }>();
  const [servers, setServers] = useState<s.Server[]>([]);
  const [role, setRole] = useState<RoleDraft | 'workflow' | 'mcp' | 'start'>();
  // otwarte ustawienia i strona, na której się zaczynają
  const [settings, setSettings] = useState<false | 'account' | 'general' | 'opencode'>(false);
  // karta telefonu: odległość od dołu okna, tuż przy ikonie
  const [phone, setPhone] = useState<number>();
  // dostęp z telefonu w tej samej sieci: adres i kod QR, gdy włączony
  const [lan, setLan] = useState<{ url: string; qr: string; fingerprint: string }>();
  const [lanError, setLanError] = useState('');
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
    const dir = kind === 'update' ? from : s.mainOf(from);
    const set = (value: boolean) => setCards((c) => ({ ...c, [dir]: { ...c[dir], [kind]: value ? Date.now() : 0 } }));
    // otwarta wcześniej karta zostałaby wyżej w historii, więc zamykamy ją i stawiamy od nowa na dole
    if (open && cardsNow.current[dir]?.[kind]) {
      set(false);
      setTimeout(() => set(true), 0);
    } else set(open);
    if (open) setTimeout(() => document.querySelector(`[data-card="${kind}"]`)?.scrollIntoView({ block: 'nearest' }), 50);
  };
  /** Karta Supabase od razu z krokami wysyłania maili; `false`, gdy projekt nie używa Supabase albo system tego nie obsługuje (smtp.rs). */
  const openMail = (folder: string) =>
    web || !navigator.userAgent.includes('Windows')
      ? Promise.resolve(false)
      : invoke<{ prepared: boolean; linked: unknown }>('supabase_linked', { folder }).then((base) => {
          if (!base.prepared && !base.linked) return false;
          mailAsked.add(s.mainOf(folder));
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
  const [width, setWidth] = useState(() => Number(localStorage.getItem('channels')) || 240);
  // panele schowane przyciskami w rogach czatu
  const [hidden, setHidden] = useState<string[]>(() => JSON.parse(localStorage.getItem('hidden-sides') ?? '[]') as string[]);
  useEffect(() => localStorage.setItem('hidden-sides', JSON.stringify(hidden)), [hidden]);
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
  const channelOf = (p: s.Project) => (BOARDS[p.channel] || (p.channel === 'github' && repo) ? p.channel : 'general');
  const closeMenu = useCallback(() => setMenu(undefined), []);
  // rozmowy schowane krzyżykiem: pracują dalej, ale nie zajmują miejsca
  const [folded, setFolded] = useState<string[]>(() => JSON.parse(localStorage.getItem('folded-chats') ?? '[]') as string[]);
  useEffect(() => localStorage.setItem('folded-chats', JSON.stringify(folded)), [folded]);
  const [layout, setLayout] = useState<s.Layout>(() => s.LAYOUTS.find((x) => x === localStorage.getItem('chat-layout')) ?? 'auto');
  useEffect(() => localStorage.setItem('chat-layout', layout), [layout]);
  // miejsca okien ustawione przeciąganiem (foldery rozmów)
  const [order, setOrder] = useState<string[]>(() => JSON.parse(localStorage.getItem('chat-order') ?? '[]') as string[]);
  useEffect(() => localStorage.setItem('chat-order', JSON.stringify(order)), [order]);
  // okno niesione za nagłówek i to, nad którym teraz jest
  const [carried, setCarried] = useState<{ from: string; over?: string }>();
  // rozmiary okien po przeciągnięciu granicy, osobno dla układu i liczby okien, oraz szerokość panelu zespołu
  const [sizes, setSizes] = useState<Record<string, s.Sizes>>(() => JSON.parse(localStorage.getItem('chat-sizes') ?? '{}') as Record<string, s.Sizes>);
  useEffect(() => localStorage.setItem('chat-sizes', JSON.stringify(sizes)), [sizes]);
  const [teamWidth, setTeamWidth] = useState(() => Number(localStorage.getItem('team-width')) || undefined);
  useEffect(() => localStorage.setItem('team-width', String(teamWidth ?? '')), [teamWidth]);
  // rozmowy, które skończyły pracę, gdy patrzyłeś na inny projekt; znak znika po wejściu do projektu
  const [fresh, setFresh] = useState<string[]>([]);
  const here = state?.projects[state.current]?.config.folder;
  useEffect(() => {
    const same = (dir: string) => dir === here || (!web && !!here && s.mainOf(dir) === s.mainOf(here));
    if (fresh.some(same)) setFresh(fresh.filter((dir) => !same(dir)));
  }, [here, fresh]);
  const openingChat = useRef(false);
  const chatsMenuNow = useRef<() => Item[]>(() => []);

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
    void invoke<{ url: string; qr: string; fingerprint: string } | null>('lan_current').then((link) => link && setLan(link));
  }, []);
  useEffect(() => {
    if (!state || web) return;
    const rest = { accounts, servers, lang, user: account.email?.split('@')[0] ?? null };
    remote.setSource(() => s.fit(state, rest));
    remote.changed();
    if (lan) void invoke('lan_publish', { shot: JSON.stringify({ state: s.mirror(state), ...rest }) });
  }, [state, lan, accounts, servers, account.email]);
  const toggleLan = () => {
    setLanError('');
    if (lan) return void invoke('lan_stop').then(() => setLan(undefined));
    invoke<{ url: string; qr: string; fingerprint: string }>('lan_start').then(setLan, (error) => setLanError(String(error)));
  };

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
      // Only operational metadata is retained by the trace writer.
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
        if (project) void openMail(project.config.folder);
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

  // nowsze wersje programów agentów: sprawdzane przy starcie i na żądanie w ustawieniach
  const [clis, setClis] = useState<s.Cli[]>();
  const cliScan = useRef(0);
  const checkClis = useCallback(async () => {
    const scan = ++cliScan.current;
    const versions = await invoke<s.Cli[]>('cli_versions');
    if (scan === cliScan.current) setClis(versions);
  }, []);
  useEffect(() => {
    if (web) return;
    const check = () => void checkClis().catch((error) => console.error(error));
    check();
    const timer = setInterval(check, 3_600_000);
    return () => clearInterval(timer);
  }, [checkClis]);
  // po instalacji albo logowaniu na stronie „Agenci”
  const recheckAgent = useCallback(async (tool: s.Tool) => {
    const account = await invoke<s.Account>('account', { tool });
    setAccounts((a) => {
      const next = { ...a, [tool]: account };
      localStorage.setItem('accounts', JSON.stringify(next));
      return next;
    });
    await checkClis();
  }, [checkClis]);
  const installing = useRef<Partial<Record<s.Tool, s.CliUpdate>>>({});
  // wszystkie trwające aktualizacje i te z nich, które czekają na wspólny folder npm
  const [updating, setUpdating] = useState<s.Tool[]>([]);
  const [waiting, setWaiting] = useState<s.Tool[]>([]);
  const [install] = useState(() => s.oneByOne<s.Tool, void>((all, queued) => (setUpdating(all), setWaiting(queued))));
  const pendingStarts = useRef(new Set<number>());
  const updateCli = (tool: s.Tool) =>
    install(tool, async () => {
      if (latest.current && s.localBusy(latest.current, tool)) throw t('An agent is using this model. Update when it finishes.', 'Agent używa teraz tego modelu. Zaktualizuj, gdy skończy.', 'Un agente está usando este modelo. Actualiza cuando termine.');
      const finished = invoke<s.Cli>('cli_update', { tool }).then((done) => {
        // Skan rozpoczęty przed instalacją może jeszcze zwrócić starą wersję.
        cliScan.current++;
        setClis((list) => list?.map((c) => (c.tool === tool ? done : c)));
        // nowsza wersja może mieć nowe modele
        invoke<s.Account>('account', { tool }).then((account) => setAccounts((a) => ({ ...a, [tool]: account })));
      }).finally(() => delete installing.current[tool]);
      installing.current[tool] = { tool, finished };
      return finished;
    }, clis?.find((c) => c.tool === tool)?.npm ?? true);

  // zapis ustawień po każdej zmianie i zatrzymanie agentów, którzy zniknęli ze stanu
  useEffect(() => {
    if (!state || web) return;
    const ids = s.runningIds(state);
    const gone = running.current.filter((id) => !ids.includes(id));
    for (const id of gone) pendingStarts.current.delete(id);
    if (gone.length) invoke('stop', { ids: gone });
    running.current = ids;

    // historia: serializujemy tylko, gdy zmieniły się wiadomości, sesje lub wybrany agent
    const keys = state.projects.flatMap((p) => [p.posts, p.title, p.notes, p.memory, p.selected, p.ask, p.asking, p.queue, p.checking, p.unproven, p.merge, p.batch, p.ci, p.ready, p.paused, Object.values(p.chats).map((c) => `${c.session}:${c.run}`).join()]);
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

  // karta telefonu zamyka się kliknięciem obok i klawiszem Escape
  useEffect(() => {
    if (phone === undefined) return;
    const close = (e: Event) => !(e instanceof MouseEvent && (e.target as Element).closest('.pop, .phone')) && setPhone(undefined);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setPhone(undefined);
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', key);
    };
  }, [phone]);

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

  /** Uruchamia agenta: na Twoją wiadomość, na zlecenie albo z raportem. */
  const launch = (p: s.Project, agent: s.Agent, text: string, extra: Partial<s.Chat>, post?: [string, string, string], order?: s.Order, images: string[] = [], reply = order?.reply) => {
    const folder = p.config.folder;
    const chat = p.chats[agent.name];
    const run = ++lastRun;
    // praca programisty idzie potem do sprawdzeń; recenzent dostaje świeżą rozmowę, bez tłumaczeń autora
    const job = order?.job ?? (s.isRole(agent.role, 'programmer') && !order?.report ? { task: text, author: agent.name, boss: extra.boss, left: extra.left ?? 0, round: 0, note: order?.note, batch: order?.batch } : undefined);
    const session = job?.review ? undefined : chat?.session;
    // lekka recenzja: niski wysiłek, o ile model go zna
    if (job?.review && job.light && s.effortsFor(accounts, agent.tool, agent.model).includes('low')) agent = { ...agent, effort: 'low' };
    trace(folder, 'launch', { run, to: agent.name, from: order?.from ?? s.ME, report: !!order?.report, review: !!job?.review, round: job?.round, task: job?.task, boss: job?.boss ?? extra.boss, left: extra.left });
    update(folder, (now) => {
      let next = { ...now, queue: now.queue.filter((o) => o !== order) };
      let work = job;
      // nowe zadanie programisty trafia do #budowa i samo oznaczy się jako zrobione po recenzji
      if (job && !job.note && !job.review) {
        const filed = s.track(next, job.task, order?.from ?? s.ME, Date.now());
        next = filed.project;
        work = { ...job, note: filed.id };
      }
      if (post) {
        next = s.say(next, ...post, Date.now());
        // czas pracy należy do odpowiedzi, nie do zlecenia
        next.posts[next.posts.length - 1].took = undefined;
        if (images.length) next.posts[next.posts.length - 1].images = images;
        if (reply) next.posts[next.posts.length - 1].reply = reply;
      }
      const orderPost = post && order && post[0] !== s.ME ? next.posts.length - 1 : undefined;
      return { ...next, ready: work ? undefined : next.ready, chats: { ...next.chats, [agent.name]: { session, run, orderPost, steps: [], started: Date.now(), ...extra, job: work, last: { ...(order ?? { from: s.ME, to: agent.name, text, left: extra.left ?? 0, mine: true, images, reply }), role: agent.role } } } };
    });
    const args = s.sendArgs(p, agent, text, { run, session, job, order, images, reply });
    if (installing.current[agent.tool]) pendingStarts.current.add(run);
    // zadanie programisty dostaje własny branch, zanim agent dotknie plików; poprawki i recenzja zostają na nim
    const branch = async () => {
      if (p.memory?.enabled) {
        const data = await readMemory(invoke, p).catch(() => undefined);
        if (data) args.prompt += contextFor(data.docs, data.notes,
          s.isRole(agent.role, 'reviewer') ? 'reviewer' : s.isRole(agent.role, 'programmer') ? 'programmer' : 'coordinator');
      }
      if (!job || job.review) return;
      const note = await invoke<string | null>('task_start', { folder, task: text }).catch((error) => String(error));
      if (note) update(folder, (now) => s.say(now, 'koordo', s.YELLOW, note, Date.now()));
    };
    s.startAfterUpdate(installing.current[agent.tool], agent.tool, () => pendingStarts.current.delete(run), () => branch().then(() => invoke<void>('send', args))).catch((error) => {
      const now = Date.now();
      setState((st) => st && s.applyEvent(s.applyEvent(st, { run, kind: 'error', data: String(error) }, now), { run, kind: 'done' }, now));
    });
  };

  // „Ponów” pod błędem agenta: to samo zlecenie wraca do kolejki
  useEffect(() => {
    if (web) return;
    const again = (e: Event) => {
      const post = (e as CustomEvent<s.Post>).detail;
      setState((st) => st && { ...st, projects: st.projects.map((p) => {
        if (post.resume && p.posts.includes(post)) return s.unpause(p);
        const order = p.posts.includes(post) ? s.retryOrder(p, post) : undefined;
        if (!order) return p;
        // po kliknięciu przycisk znika, bo sprawa jest obsłużona
        const cleared = s.isFailure(post) || post.retry ? { ...p, posts: p.posts.map((x) => (x === post ? { ...x, retry: undefined, color: s.MUTED } : x)) } : p;
        // adresat mógł zniknąć z zespołu przez zmianę koordynatora: przekaż tę samą pracę następcy jego roli
        if (!p.config.agents.some((a) => a.name === order.to)) {
          const heir = s.successor(p, order);
          if (heir) {
            const moved = s.transfer(order, heir);
            return s.say({ ...cleared, queue: [...cleared.queue, moved] }, 'koordo', s.YELLOW, t(`${order.to} is no longer on the team. Handing the task to @${heir.name} (${s.roleLabel(heir.role)}).`, `${order.to} nie ma już w zespole. Przekazuję zadanie do @${heir.name} (${s.roleLabel(heir.role)}).`, `${order.to} ya no está en el equipo. Paso la tarea a @${heir.name} (${s.roleLabel(heir.role)}).`), Date.now());
          }
          const team = p.config.agents.map((a) => a.name).join(', ');
          return s.say(cleared, 'koordo', s.YELLOW, t(`${order.to} is no longer on the team, so this task has no addressee. Write it to one of: ${team}.`, `${order.to} nie ma już w zespole, więc to zadanie nie ma adresata. Napisz je do jednego z: ${team}.`, `${order.to} ya no está en el equipo, así que esta tarea no tiene destinatario. Escríbela a uno de estos: ${team}.`), Date.now());
        }
        return s.unpause({ ...cleared, queue: [...p.queue, order] });
      }) });
    };
    const recover = (e: Event) => {
      const run = (e as CustomEvent<number>).detail;
      setState((st) => st && { ...st, projects: st.projects.map((p) => s.retryWithoutBrowser(p, run, Date.now())) });
    };
    // po wyczerpanym limicie to samo zadanie idzie do wybranego z zespołu
    const handover = (e: Event) => {
      const { post, to } = (e as CustomEvent<{ post: s.Post; to: string }>).detail;
      setState((st) => st && { ...st, projects: st.projects.map((p) => {
        const order = p.posts.includes(post) ? s.retryOrder(p, post) : undefined;
        const agent = p.config.agents.find((a) => a.name === to);
        if (!order || !agent) return p;
        const cleared = { ...p, posts: p.posts.map((x) => (x === post ? { ...x, retry: undefined, color: s.MUTED } : x)) };
        const said = s.say(cleared, 'koordo', s.YELLOW, t(`Handing the task to @${to}.`, `Przekazuję zadanie @${to}.`, `Paso la tarea a @${to}.`), Date.now());
        return s.unpause({ ...said, queue: [...said.queue, s.transfer(order, agent)] });
      }) });
    };
    // logowanie kończy się w przeglądarce albo w terminalu, a wynik widać po ponownym sprawdzeniu konta
    const login = (e: Event) => {
      const tool = (e as CustomEvent<s.Tool>).detail;
      // OpenCode pyta o dostawcę, a wybiera się go w ustawieniach
      if (tool === 'opencode') return setSettings('opencode');
      const say = (color: string, text: string) => setState((st) => st && { ...st, projects: st.projects.map((p, i) => (i === st.current ? s.say(p, 'koordo', color, text, Date.now()) : p)) });
      say(s.MUTED, t(`Finish signing in to ${s.TITLES[tool]} in the window that opens.`, `Dokończ logowanie do ${s.TITLES[tool]} w oknie, które się otworzy.`, `Termina de iniciar sesión en ${s.TITLES[tool]} en la ventana que se abre.`));
      void invoke<boolean>('agent_login', { tool })
        .then(async (done) => {
          const account = await invoke<s.Account>('account', { tool });
          setAccounts((a) => ({ ...a, [tool]: account }));
          if (done && account.loggedIn) say(s.MUTED, t(`Signed in to ${s.TITLES[tool]}. You can retry the task.`, `Zalogowano do ${s.TITLES[tool]}. Możesz ponowić zadanie.`, `Sesión iniciada en ${s.TITLES[tool]}. Puedes reintentar la tarea.`));
        })
        .catch((error) => say(s.YELLOW, String(error)));
    };
    window.addEventListener('agent-login', login);
    window.addEventListener('retry', again);
    window.addEventListener('handover', handover);
    window.addEventListener('retry-without-browser', recover);
    return () => {
      window.removeEventListener('agent-login', login);
      window.removeEventListener('retry', again);
      window.removeEventListener('handover', handover);
      window.removeEventListener('retry-without-browser', recover);
    };
  }, []);

  // karta recenzji i przełącznik „pytaj” z panelu zespołu
  useEffect(() => {
    if (web) return;
    const choose = (e: Event) => {
      const { folder, choice } = (e as CustomEvent<{ folder: string; choice: s.ReviewChoice }>).detail;
      update(folder, (p) => s.unpause(s.decide(p, choice, Date.now())));
    };
    const mode = (e: Event) => {
      const { folder, ask } = (e as CustomEvent<{ folder: string; ask: boolean }>).detail;
      update(folder, (p) => ({ ...p, ask }));
    };
    const merge = (e: Event) => {
      const { folder, branch } = (e as CustomEvent<{ folder: string; branch: string }>).detail;
      update(folder, (p) => s.mergeNow(p, branch));
    };
    const prove = (e: Event) => update((e as CustomEvent<string>).detail, (p) => s.proveNow(p, Date.now()));
    window.addEventListener('prove', prove);
    window.addEventListener('task-merge', merge);
    window.addEventListener('review', choose);
    window.addEventListener('review-mode', mode);
    return () => {
      window.removeEventListener('prove', prove);
      window.removeEventListener('task-merge', merge);
      window.removeEventListener('review', choose);
      window.removeEventListener('review-mode', mode);
    };
  }, [update]);

  // zadanie przeszło: commit i scalenie jego brancha
  const merging = useRef(new Set<string>());
  useEffect(() => {
    for (const p of web ? [] : (state?.projects ?? [])) {
      const folder = p.config.folder;
      if (p.merge === undefined || p.paused || merging.current.has(folder)) continue;
      if (Object.values(p.chats).some((c) => c.run !== undefined && c.job && !c.job.review)) continue;
      merging.current.add(folder);
      invoke<string | null>('task_finish', { folder, message: p.merge })
        .then((said) => ({ said }), (error) => ({ error: String(error) }))
        .then((result) => {
          merging.current.delete(folder);
          update(folder, (now) => s.merged(now, p.merge!, result, Date.now()));
          if ('said' in result && result.said) setState((st) => st && s.handUp(st, folder));
        });
    }
  }, [state, update]);

  // zlecenia i raporty ruszają, gdy adresat jest wolny
  useEffect(() => {
    for (const p of web ? [] : (state?.projects ?? [])) {
      if (p.paused) continue;
      // paczka, z której ktoś odpadł bez słowa (usunięty z zespołu), też musi trafić do sprawdzeń
      if (s.settle(p) !== p) {
        update(p.config.folder, s.settle);
        continue;
      }
      const order = p.queue.find((o) => p.chats[o.to]?.run === undefined && !s.held(p, o));
      if (!order) continue;
      const agent = p.config.agents.find((a) => a.name === order.to);
      if (!agent) {
        // zlecenie do kogoś, kogo już nie ma w zespole, nie może przepaść bez śladu
        const team = p.config.agents.map((a) => a.name).join(', ') || t('nobody', 'nikt', 'nadie');
        update(p.config.folder, (now) => s.say({ ...now, queue: now.queue.filter((o) => o !== order) }, 'koordo', s.YELLOW, t(`The task for ${order.to} was dropped: ${order.to} is no longer on the team. The team now: ${team}.`, `Zlecenie dla ${order.to} przepadło: ${order.to} nie ma już w zespole. Zespół teraz: ${team}.`, `La tarea para ${order.to} se ha descartado: ${order.to} ya no está en el equipo. El equipo ahora: ${team}.`), Date.now()));
        continue;
      }
      // Twoja wiadomość jest już na czacie i nie ma zleceniodawcy
      if (order.mine) {
        launch(p, agent, order.text, { left: order.left }, undefined, order, order.images);
        continue;
      }
      const post: [string, string, string] | undefined = order.report || order.resumed
        ? undefined
        : [order.from, s.agentColor(p.config, order.from), `@${order.to} ${order.text}`];
      launch(p, agent, order.text, { left: order.left, boss: s.bossOf(p.config, order) }, post, order);
    }
  }, [state]);

  // po pushu z karty śledzimy testy GitHuba (GitLaba jeszcze nie), także gdy karta już zniknęła
  useEffect(() => {
    if (web) return;
    const pushed = (e: Event) => {
      const { site, folder, sha, title } = (e as CustomEvent<{ site: Site; folder: string; sha: string; title: string }>).detail;
      // wysłane zmiany mają już swój opis w historii
      const done = `✓ ${site === 'gitlab' ? 'GitLab' : 'GitHub'}: ${t(`sent “${title}”`, `wysłane „${title}”`, `envió “${title}”`)}`;
      update(folder, (p) => ({ ...s.say(p, 'koordo', s.YELLOW, done, Date.now()), commits: [], ready: p.ready?.filter((kind) => kind !== 'github' && !(p.auto === 'Cloudflare' && kind === 'cloud')), ...(site === 'github' && { ci: { sha, since: Date.now() } }) }));
    };
    window.addEventListener('pushed', pushed);
    // klucze z .env są tylko u Ciebie: budowanie z GitHuba ich nie widzi, a wdrożenie z Koordo tak
    const keys = (e: Event) => {
      const { folder } = (e as CustomEvent<{ folder: string }>).detail;
      void invoke<string[]>('cloud_env_names', { folder }).then(async (names) => {
        if (!names.length) return;
        // tylko gdy użytkownik włączył „Wdrażaj po pushu”; inaczej deploy jest jego decyzją i dostaje podpowiedź w karcie
        if (latest.current?.projects.find((p) => p.config.folder === folder)?.auto !== 'Cloudflare') {
          card(folder, 'cloud', true);
          return;
        }
        update(folder, (p) => s.say(p, 'koordo', s.YELLOW, t(
          `Cloudflare builds from GitHub without your keys from .env (${names.join(', ')}). When it finishes I deploy again from here so they reach the site.`,
          `Cloudflare buduje z GitHuba bez Twoich kluczy z .env (${names.join(', ')}). Gdy skończy, wdrożę jeszcze raz stąd, żeby trafiły na stronę.`,
          `Cloudflare compila desde GitHub sin tus claves de .env (${names.join(', ')}). Cuando termine, despliego de nuevo desde aquí para que lleguen al sitio.`,
        ), Date.now()));
        await invoke('cloud_wait_build', { folder });
        const result = await invoke<{ ok: boolean; log: string }>('cloud_deploy', { folder });
        if (result.ok) window.dispatchEvent(new CustomEvent('deployed', { detail: { folder } }));
        else update(folder, (p) => s.say(p, 'koordo', s.RED, `${t('Cloudflare: the deployment with your keys failed', 'Cloudflare: wdrożenie z Twoimi kluczami nie wyszło', 'Cloudflare: el despliegue con tus claves falló')}\n${result.log.slice(-400)}`, Date.now()));
      }, () => {});
    };
    window.addEventListener('pushed', keys);
    // hosting podłączony do repozytorium; po panelu Cloudflare następny krok to wysyłka, więc od razu karta GitHub
    const connected = (event: Event) => {
      const { folder, host = 'Cloudflare', enabled = true } = (event as CustomEvent<{ folder: string; host?: s.Host; enabled?: boolean }>).detail;
      update(folder, (p) => enabled ? { ...p, auto: host } : p.auto === host ? { ...p, auto: undefined } : p);
      if (host === 'Cloudflare' && enabled) card(folder, 'github', true);
    };
    window.addEventListener('connected', connected);
    // ręczne wdrożenie też zostawia ślad na czacie, jak wysyłka
    const deployed = (event: Event) => {
      const { folder } = (event as CustomEvent<{ folder: string }>).detail;
      update(folder, (p) => ({ ...s.say(p, 'koordo', s.YELLOW, `✓ Cloudflare: ${t('deployed', 'wdrożone', 'desplegado')}`, Date.now()), ready: p.ready?.filter((kind) => kind !== 'cloud') }));
    };
    window.addEventListener('deployed', deployed);
    // wynik aktualizacji technologii zostaje w historii, jak wdrożenie
    const techUpdated = (event: Event) => {
      const { folder, ok, text, items, phase, log } = (event as CustomEvent<{ folder: string; ok: boolean; text: string; items: s.TechItem[]; phase: 'update' | 'checks'; log: string }>).detail;
      update(folder, (p) => {
        const said = s.say(p, 'koordo', ok ? s.YELLOW : s.RED, text, Date.now());
        // błąd niesie zlecenie naprawy, więc ten wpis ma własny przycisk „Napraw”
        const order = ok ? undefined : s.techFixOrder(p, items, phase, log);
        return order ? { ...said, posts: said.posts.map((post, i) => (i === said.posts.length - 1 ? { ...post, retry: order, fix: true } : post)) } : said;
      });
    };
    window.addEventListener('tech-updated', techUpdated);
    // „Napraw” z karty aktualizacji
    const techFix = (event: Event) => {
      const { folder, items, phase, log } = (event as CustomEvent<{ folder: string; items: s.TechItem[]; phase: 'update' | 'checks'; log: string }>).detail;
      update(folder, (p) => s.techFix(p, items, phase, log, Date.now()));
    };
    window.addEventListener('tech-fix', techFix);
    // wynik sprawdzenia błędów w Sentry z paska bocznego
    const sentry = (event: Event) => {
      const { folder, issues, error } = (event as CustomEvent<{ folder: string; issues?: s.SentryIssue[]; error?: string }>).detail;
      const now = Date.now();
      update(folder, (p) => (error ? s.say(p, 'koordo', s.RED, `✗ Sentry: ${error}`, now) : s.sentryPost(p, issues ?? [], now)));
    };
    window.addEventListener('sentry', sentry);
    // „Napraw” pod błędem: ślad stosu z Sentry i zadanie dla programisty
    const fix = (event: Event) => {
      const { folder, issues } = (event as CustomEvent<{ folder: string; issues: s.SentryIssue[] }>).detail;
      void Promise.all(issues.map((i) => invoke<string>('sentry_trace', { folder, id: i.id ?? '' }).catch(() => '')))
        .then((traces) => update(folder, (p) => s.sentryFix(p, issues, traces, Date.now())));
    };
    window.addEventListener('sentry-fix', fix);
    // nowy projekt Sentry: koordynator wpina jego klucz w kod
    const created = (event: Event) => {
      const { folder, dsn } = (event as CustomEvent<{ folder: string; dsn: string }>).detail;
      update(folder, (p) => s.sentryWire(p, dsn, Date.now()));
    };
    window.addEventListener('sentry-created', created);
    // projekt Supabase wybrany albo założony na karcie
    const linked = (event: Event) => {
      const { folder, name, created } = (event as CustomEvent<{ folder: string; name: string; created: boolean }>).detail;
      // połączenie włącza agentom narzędzia Supabase dla tego jednego projektu (wyłączysz w pasku bocznym)
      update(folder, (p) => ({
        ...s.say(p, 'koordo', s.YELLOW, `✓ Supabase: ${created ? t('created and connected', 'założono i połączono', 'creado y conectado') : t('connected', 'połączono', 'conectado')} “${name}”`, Date.now()),
        config: { ...p.config, mcp: [...new Set([...p.config.mcp, 'supabase'])] },
      }));
      loginDone(folder, 'supabase', true);
    };
    window.addEventListener('supabase-linked', linked);
    const actions = (event: Event) => {
      const { folder, text } = (event as CustomEvent<{ folder: string; text: string }>).detail;
      update(folder, (p) => s.say(p, 'koordo', s.YELLOW, text, Date.now()));
    };
    window.addEventListener('actions-done', actions);
    const googleAccess = (event: Event) => {
      const { folder, enabled } = (event as CustomEvent<{ folder: string; enabled: boolean }>).detail;
      update(folder, (p) => {
        const mcp = p.config.mcp.filter((name) => name !== 'gcloud' && name !== '!gcloud');
        if (enabled) mcp.push('gcloud');
        return { ...p, config: { ...p.config, mcp } };
      });
    };
    window.addEventListener('gcloud-access', googleAccess);
    const blenderLinked = (event: Event) => {
      const { folder } = (event as CustomEvent<{ folder: string }>).detail;
      update(folder, (p) => ({
        ...p,
        config: { ...p.config, mcp: [...p.config.mcp.filter((name) => name !== '!blender' && name !== 'blender'), 'blender'] },
      }));
    };
    window.addEventListener('blender-linked', blenderLinked);
    const signedIn = (event: Event) => {
      const { folder, service, title } = (event as CustomEvent<{ folder: string; service: string; title: string }>).detail;
      update(folder, (p) => ({
        ...s.say(p, 'koordo', s.YELLOW, `✓ ${title}: ${t('connected', 'połączono', 'conectado')}`, Date.now()),
        config: { ...p.config, mcp: [...new Set([...p.config.mcp, service])] },
      }));
      loginDone(folder, service, true);
    };
    window.addEventListener('oauth-linked', signedIn);
    const cloud = (event: Event) => {
      const { folder } = (event as CustomEvent<{ folder: string }>).detail;
      update(folder, (p) =>
        p.config.mcp.includes('cloudflare')
          ? p
          : { ...s.say(p, 'koordo', s.YELLOW, `✓ Cloudflare: ${t('agents got its MCP tools', 'agenci dostali narzędzia MCP', 'los agentes tienen sus herramientas MCP')}`, Date.now()), config: { ...p.config, mcp: [...p.config.mcp, 'cloudflare'] } },
      );
    };
    window.addEventListener('cloud-signed-in', cloud);
    return () => {
      window.removeEventListener('sentry', sentry);
      window.removeEventListener('sentry-fix', fix);
      window.removeEventListener('sentry-created', created);
      window.removeEventListener('supabase-linked', linked);
      window.removeEventListener('actions-done', actions);
      window.removeEventListener('oauth-linked', signedIn);
      window.removeEventListener('gcloud-access', googleAccess);
      window.removeEventListener('blender-linked', blenderLinked);
      window.removeEventListener('cloud-signed-in', cloud);
      window.removeEventListener('pushed', pushed);
      window.removeEventListener('pushed', keys);
      window.removeEventListener('connected', connected);
      window.removeEventListener('deployed', deployed);
      window.removeEventListener('tech-updated', techUpdated);
      window.removeEventListener('tech-fix', techFix);
    };
  }, [update]);
  const pushes = JSON.stringify((web ? undefined : state)?.projects.flatMap((p) => (p.ci ? [[p.config.folder, p.ci.sha]] : [])) ?? []);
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
            const since = latest.current?.projects.find((p) => p.config.folder === folder && p.ci?.sha === sha)?.ci?.since;
            update(folder, (p) => s.ciResult(p, sha, result, Date.now()));
            // wdrożone: po chwili ruchu na stronie pytamy Sentry, czy pojawiło się coś nowego
            // ponytail: czeka w pamięci (restart programu gubi) i tylko po wysyłce, nie po ręcznym wdrożeniu
            if (result.state === 'passed' && result.host && since) {
              setTimeout(() => {
                invoke<s.SentryIssue[]>('sentry_issues', { folder }).then((list) => {
                  const fresh = s.newIssues(list, since);
                  if (fresh.length) update(folder, (p) => s.sentryPost(p, fresh, Date.now(), true));
                }, () => {});
              }, 5 * 60_000);
            }
            // karta z przyciskiem „Wyślij” czeka na poprawkę
            if (result.state === 'failed') card(folder, 'github', true);
          });
      }
    }, 10_000);
    return () => clearInterval(timer);
  }, [pushes]);

  const verifying = useRef(new Set<number>());
  useEffect(() => {
    if (web || !state) return;
    for (const run of verifying.current) {
      if (!state.projects.some(p => p.checking?.run === run)) {
        verifying.current.delete(run);
        void invoke('stop_verification', { run });
      }
    }
    for (const p of web ? [] : (state?.projects ?? [])) {
      const { folder } = p.config;
      const check = p.checking;
      if (p.paused || !check || verifying.current.has(check.run)) continue;
      verifying.current.add(check.run);
      invoke<s.Verified>('verify', { folder, run: check.run, since: check.since, trusted: check.trusted })
        .catch((error) => ({ files: ['?'], checks: [], note: String(error) }))
        .then((result) => {
          verifying.current.delete(check.run);
          update(folder, (now) => s.checked(now, check.run, result, Date.now()));
          // nie było czym sprawdzić: karta z „Zainstaluj” wraca pod tę wiadomość, także zamknięta
          if (result.note && !result.checks.length) void invoke<s.Program[]>('missing_programs', { folder }).then((missing) => {
            if (missing.some((program) => program === 'node' || program === 'python' || program === 'rust')) window.dispatchEvent(new Event('programs-needed'));
          }, () => {});
        });
    }
  }, [state]);

  // flow log: new messages (not the agents' own, the backend logs those raw) and every order entering the queue
  useEffect(() => {
    latest.current = state;
    if (!state || web) return;
    const log = primed.current;
    primed.current = true;
    for (const p of state.projects) {
      const { folder } = p.config;
      const agents = p.config.agents.map((a) => a.name);
      for (const post of p.posts) {
        if (seen.current.has(post)) continue;
        seen.current.add(post);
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
    setTip(undefined);
    setMenu({ x: e.clientX, y: e.clientY, items });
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

  const sendTo = (project: s.Project, typed: string, images: string[] = [], chosen = project.selected, note?: string, reply?: s.Reply) => {
    const { folder } = project.config;
    // napisane „@Nazwa …” kieruje wiadomość do tego agenta
    const { to = chosen, text } = s.addressee(project.config.agents, typed);
    const agent = project.config.agents.find((a) => a.name === to);
    if (!text && !images.length) return false;
    if (s.wantsCloud(text)) card(folder, 'cloud', true);
    if (s.wantsVercel(text)) card(folder, 'vercel', true);
    if (s.wantsNetlify(text)) card(folder, 'netlify', true);
    if (s.wantsRailway(text)) card(folder, 'railway', true);
    if (s.wantsGithub(text)) card(folder, 'github', true);
    if (s.wantsGitlab(text)) card(folder, 'gitlab', true);
    // z przeglądarki wiadomość idzie do komputera; karty otwierają się też tutaj
    if (web) {
      if (images.length) {
        alert(t('Send attachments on the computer.', 'Załączniki wyślij na komputerze.', 'Envía los adjuntos desde el equipo.'));
        return false;
      }
      void act('send', folder, typed, images, chosen, note, reply);
      return true;
    }
    // o serwer nie prosimy agenta: koordo włącza go sam, a agent dostaje tylko resztę zadania
    if (s.wantsRun(text) && servers.some((x) => x.folder === folder)) {
      invoke('server_start', { folder })
        .catch(notStarted(folder))
        .finally(readServers);
      if (!images.length && s.onlyRun(text)) {
        update(folder, (p) => s.say(p, s.ME, '#fff', text, Date.now()));
        return true;
      }
    }
    // przerwana praca rusza razem z nową; agent, na którego czeka zlecenie, dostanie tę wiadomość przez kolejkę
    const owed = !!agent && !!project.paused && project.queue.some((o) => o.to === agent.name);
    if (project.paused) update(folder, s.unpause);
    if (!agent) {
      update(folder, (p) => s.say(p, 'koordo', s.RED, t('Pick who you are writing to on the right.', 'Wybierz po prawej, do kogo piszesz.', 'Elige a quién escribes a la derecha.'), Date.now()));
      return false;
    }
    const deliver = (prompt: string) => {
      const waits = s.held(project, { from: s.ME, to: agent.name, text, left: 0 });
      if (waits || owed || project.chats[agent.name]?.run !== undefined) {
        update(folder, (p) => {
          const queued = s.asked(s.queueMine(p, agent.name, text, images, Date.now(), note, reply), p, prompt);
          return waits ? s.say(queued, 'koordo', s.MUTED, t(`@${agent.name} starts this when the current change has passed review.`, `@${agent.name} zacznie, gdy obecna zmiana przejdzie recenzję.`, `@${agent.name} empezará cuando el cambio actual pase la revisión.`), Date.now()) : queued;
        });
        return;
      }
      launch(project, agent, prompt, { left: s.HANDOFFS, note }, [s.ME, '#fff', `@${agent.name} ${text}`], undefined, images, reply);
    };
    const logins = s.logins(text);
    const mail = s.wantsMail(text);
    if (!logins.length && !mail) {
      deliver(text);
      return true;
    }
    // praca z usługą, której nie połączono, czeka na kartę; połączonej agent po prostu używa
    const connected = (service: s.Login) =>
      service === 'gcloud'
        ? project.config.mcp.includes('gcloud') && invoke<s.McpServer[]>('mcp_servers', { folder: s.mainOf(folder) })
          .then((servers) => servers.some((server) => server.name === 'gcloud' && !!server.cloud_project), () => false)
        : invoke<{ linked?: unknown; connected?: boolean }>(service === 'supabase' ? 'supabase_linked' : `${service}_status`, { folder }).then((x) => !!(x.linked || x.connected), () => true);
    void (mail ? openMail(folder) : Promise.resolve(false)).then(async (steps) => {
      // kroki na karcie Supabase obejmują też logowanie do Resend
      const wanted = steps ? logins.filter((service) => service !== 'resend') : logins;
      const ok = await Promise.all(wanted.map(connected));
      const missing = wanted.filter((_, i) => !ok[i]);
      const linked = wanted.filter((_, i) => ok[i]);
      if (missing.length) update(folder, (p) => s.awaitLogin(p, agent.name, text, images, Date.now(), missing, linked, note, reply));
      else deliver(steps ? s.withMail(s.withLogins(text, linked)) : s.withLogins(text, linked));
      for (const service of wanted) if (steps && service === 'supabase') continue;
      else if (missing.includes(service) || s.aboutConnection(text)) card(folder, service, true);
    });
    return true;
  };

  /** Odpowiedź na pytanie idzie do tego, kto pytał; gdy go już nie ma, do wybranego. */
  const answerIn = (project: s.Project, note: s.Note, text: string) => {
    const { folder } = project.config;
    if (web) return void act('answer', folder, note.id, text), true;
    const to = project.config.agents.some((a) => a.name === note.by) ? note.by : project.selected;
    if (!sendTo(project, t(`Decision on “${note.text}”: ${text}`, `Decyzja w sprawie „${note.text}”: ${text}`, `Decisión sobre “${note.text}”: ${text}`), [], to)) return false;
    update(folder, (p) => ({ ...p, channel: 'general', notes: p.notes.map((n) => (n.id === note.id ? { ...n, answer: text } : n)) }));
    return true;
  };

  const stopAll = (target: string) => (web ? void act('stop', target) : update(target, (p) => s.stopAll(p, Date.now())));
  const applyNotes = (target: string, change: s.NoteChange) => {
    const apply = (p: s.Project) => ({ ...p, notes: s.changeNotes(p.notes, change) });
    if (web) return desktopOnly();
    update(target, apply);
  };
  const setNotes = (target: string, notes: s.Note[]) => applyNotes(target, s.noteChange(state.projects.find((p) => p.config.folder === target)?.notes ?? [], notes));
  const dismiss = (target: string) => (web ? void act('dismiss', target) : update(target, (p) => ({ ...p, ready: undefined })));
  const remove = (index: number) => (web ? desktopOnly() : setState((st) => st && s.removeProject(st, index)));
  const move = (from: number, to: number) => (web ? desktopOnly() : setState((st) => st && s.moveProject(st, from, to)));

  // „Uruchom” przy pomyśle lub zadaniu: zadanie idzie prosto do programisty (wtedy zostaje tym samym wpisem), pomysł do koordynatora
  const runNote = (project: s.Project, note: s.Note) => {
    const { folder } = project.config;
    const agents = project.config.agents;
    const find = (kind: 'programmer' | 'coordinator') => agents.find((a) => s.isRole(a.role, kind));
    const target = (note.kind === 'task' ? find('programmer') : undefined) ?? find('coordinator') ?? agents.find((a) => a.name === project.selected) ?? agents[0];
    if (!target) return;
    const text = note.kind === 'idea' ? t(`Implement this idea: ${note.text}`, `Zrealizuj ten pomysł: ${note.text}`, `Implementa esta idea: ${note.text}`) : note.text;
    // pomysł zostaje w #pomysły ze statusem „w toku”; do #budowa przejdzie po zakończeniu pracy
    if (sendTo(project, text, [], target.name, note.id)) update(folder, (p) => ({ ...p, channel: 'general', selected: target.name }));
  };

  const projectMenu = (index: number) => (): Item[] => {
    const target = state.projects[index].config;
    const open = () => setState((st) => st && { ...st, current: index });
    return [
      { label: t('Open project folder', 'Otwórz folder projektu', 'Abrir la carpeta del proyecto'), onClick: () => invoke('open_folder', { folder: target.folder }).catch((error) => update(target.folder, (p) => s.say(p, 'koordo', s.RED, String(error), Date.now()))) },
      'sep',
      { label: t('Add agent', 'Dodaj agenta', 'Añadir agente'), children: addAgentItems(target, accounts, (c) => (open(), change(target.folder)(c))) },
      { label: t('Add role…', 'Dodaj rolę…', 'Añadir rol…'), onClick: () => (open(), setRole({ name: '', instructions: '' })) },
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

  const addWindow = adding && <AddProject current={project && { ...project.config, folder: s.mainOf(folder) }} accounts={accounts} add={(picked, chosen, fresh) => void addFolder(picked, chosen).then(() => fresh && !web && setRole('start'))} close={() => setAdding(false)} />;

  // kliknięcia z przeglądarki idą tymi samymi drogami co kliknięcia w oknie (JSON zamienia „brak” na null)
  onCall.current = (name, raw) => {
    const [first, ...rest] = raw.map((x) => x ?? undefined) as any[];
    if (name === 'lang') return switchLang(LANGS.find((id) => id === first) ?? 'en');
    if (name === 'add') return void addFolder(first);
    const index = state?.projects.findIndex((p) => p.config.folder === first) ?? -1;
    const target = state?.projects[index];
    if (!target) return;
    if (name === 'send') sendTo(target, rest[0], rest[1], rest[2], rest[3], rest[4]);
    else if (name === 'answer') {
      const note = target.notes.find((n) => n.id === rest[0]);
      if (note) answerIn(target, note, rest[1]);
    } else if (name === 'dismiss') dismiss(first);
    else if (name === 'stop') update(first, (p) => s.stopAll(p, Date.now()));
  };

  // rozmowy obok siebie: główna zawsze, kolejne, dopóki ich nie schowasz; telefon mieści jedną
  const chats = project ? s.chatsOf(state.projects, folder) : [];
  const isMain = (dir: string) => s.mainOf(dir) === dir;
  const shown = web ? [project] : chats.filter((p) => isMain(p.config.folder) || p === project || !folded.includes(p.config.folder));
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
        delete history.current[dir];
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
    const extra = chats.filter((p) => !isMain(p.config.folder));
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
            children: extra.map((p): Item => ({ label: s.chatTitle(p), color: s.RED, disabled: s.look(p).busy, onClick: () => deleteChat(p.config.folder) })),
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
  const channels = [...CHANNELS, ...(repo ? ['github'] : [])];
  const channelTitle = (p: s.Project) => (
    <div className="grip" {...grip(p.config.folder)}>
    <button
      className="channel-title"
      title={t('Change the channel in this chat', 'Zmień kanał w tej rozmowie', 'Cambiar el canal de este chat')}
      aria-haspopup="menu"
      onClick={(e) => {
        const { left, bottom } = e.currentTarget.getBoundingClientRect();
        setMenu({ x: left, y: bottom + 4, items: () => channels.map((name) => ({ label: channelName(name), checked: channelOf(p) === name, onClick: () => update(p.config.folder, (now) => ({ ...now, channel: name })) })) });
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

  const resize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const next = Math.min(420, Math.max(180, e.clientX - 72));
    setWidth(next);
    localStorage.setItem('channels', String(next));
  };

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

  // podpowiedź nie ma sensu pod otwartym menu, które otwiera się w tym samym miejscu
  const tipped = !menu && tip && state.projects[tip.i];
  const tippedChats = !tipped ? [] : web ? [tipped] : s.chatsOf(state.projects, tipped.config.folder);
  const questions = tippedChats.flatMap(s.waitingFor);
  const agentsBusy = state.projects.some((p) => s.look(p).busy);
  const rail = (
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
        if (!web && !isMain(p.config.folder)) return null;
        const all = web ? [p] : s.chatsOf(state.projects, p.config.folder);
        const waiting = all.some((x) => s.look(x).waiting > 0);
        const done = !waiting && !all.includes(project) && all.some((x) => fresh.includes(x.config.folder)) && !all.some((x) => s.look(x).busy);
        return <button
          key={p.config.folder}
          className={all.includes(project) ? 'server active' : 'server'}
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
          onClick={() => !all.includes(project) && setState({ ...state, current: i })}
          onContextMenu={(e) => !web && openMenu(e, projectMenu(i))}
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
      {!web && <button className="server add" title={t('Add project', 'Dodaj projekt', 'Añadir proyecto')} onClick={() => setAdding(true)}>
        <span>+</span>
      </button>}
      {tipped && (
        <div className="tip" style={{ left: tip.x, top: tip.y }}>
          <b>{s.fullName(tipped)}</b>
          <small>{tipped.config.folder}</small>
          {tippedChats.flatMap((p) => p.config.agents.filter((a) => p.chats[a.name]?.run !== undefined).map((a) => (
            <span key={`${p.config.folder} ${a.name}`} className="working">
              <Avatar name={a.name} color={s.agentColor(p.config, a.name)} tool={a.tool} size={20} />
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
      {phone !== undefined && (
        <div className="pop" style={{ '--below': `${phone}px` } as React.CSSProperties}>
          <strong>{t('How do you want to work remotely?', 'W jaki sposób chcesz pracować zdalnie?', '¿Cómo quieres trabajar a distancia?')}</strong>
          <section>
            <button onClick={toggleLan}>
              <svg viewBox="0 0 24 24">
                <path d="M5 12.55a11 11 0 0 1 14.08 0M1.42 9a16 16 0 0 1 21.16 0M8.53 16.11a6 6 0 0 1 6.95 0M12 20h.01" />
              </svg>
              {lan ? t('Turn off local access', 'Wyłącz dostęp lokalny', 'Desactivar el acceso local') : t('Locally', 'Lokalnie', 'En local')}
            </button>
            {lan ? (
              <>
                <img className="qr" src={`data:image/svg+xml,${encodeURIComponent(lan.qr)}`} alt={t('QR code with the address for your phone', 'Kod QR z adresem dla telefonu', 'Código QR con la dirección para tu teléfono')} />
                <button className="address" title={t('Open in the browser', 'Otwórz w przeglądarce', 'Abrir en el navegador')} onClick={() => invoke('lan_open')}>{lan.url}</button>
                <p>{t('HTTPS uses a new self-signed certificate each session. Compare the entire SHA-256 fingerprint on your phone before connecting. If you cannot verify it, stop. Keep the link private. It allows chat and agent tasks.', 'HTTPS używa nowego certyfikatu własnego w każdej sesji. Przed połączeniem porównaj na telefonie cały odcisk SHA-256. Jeśli nie możesz go sprawdzić, przerwij. Chroń link. Daje dostęp do czatu i zlecania zadań.', 'HTTPS usa un certificado autofirmado por sesión. Compara toda la huella SHA-256 en el teléfono antes de conectarte. Si no puedes verificarla, detente. Protege el enlace. Permite chatear y encargar tareas.')}</p>
                <code className="address">{lan.fingerprint}</code>
              </>
            ) : (
              <p>{lanError || t('From a phone on the same Wi-Fi', 'Z telefonu w tej samej sieci Wi-Fi', 'Desde un teléfono en la misma Wi-Fi')}</p>
            )}
          </section>
          <section>
            <button onClick={() => { setPhone(undefined); setSettings('account'); }}>
              <svg viewBox="0 0 24 24">
                <circle cx="12" cy="12" r="10" />
                <path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
              </svg>
              {t('Online', 'Online', 'En línea')}
            </button>
            <p>{t('From anywhere, with your account', 'Z dowolnego miejsca, przez Twoje konto', 'Desde cualquier lugar, con tu cuenta')}</p>
          </section>
        </div>
      )}
      <Notices
        projects={state.projects}
        finished={(dir) => setFresh((all) => [...all.filter((x) => x !== dir), dir])}
        open={(folder, channel) => {
          setScreen('chat');
          setState((st) => st && { ...st, current: Math.max(0, st.projects.findIndex((p) => p.config.folder === folder)) });
          update(folder, (p) => ({ ...p, channel }));
        }}
      />
      <UpdateToasts busy={agentsBusy} clis={clis} updating={updating} waiting={waiting} updateCli={updateCli} />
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
  const open = project.notes.filter((n) => n.kind === 'decision' && !n.answer).length;
  const openCard = (kind: Parameters<typeof card>[1]) => {
    if (web) return desktopOnly();
    card(folder, kind, true);
    // karta mieszka w #ogólny; konta i wysyłka zawsze w głównej rozmowie
    update(s.mainOf(folder), (p) => ({ ...p, channel: 'general' }));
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
              onClick={() => (setScreen('chat'), update(folder, (p) => ({ ...p, channel: name })))}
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
        {!web && state.projects.filter(p => isMain(p.config.folder)).map(p => <ProjectMemory key={p.config.folder} project={p} channel={project.channel} visible={p.config.folder===s.mainOf(folder)} update={update} />)}
        {web && (
          <div className="me">
            <span className="account online">{(host ?? t('Guest', 'Gość', 'Invitado'))[0].toUpperCase()}</span>
            <div>
              <b>{host ?? t('Guest', 'Gość', 'Invitado')}</b>
              <small>{offline ? t('No connection', 'Brak połączenia', 'Sin conexión') : t('Connected to the computer', 'Połączono z komputerem', 'Conectado al equipo')}</small>
            </div>
          </div>
        )}
        <div className="resize" onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={resize} onDoubleClick={() => (setWidth(240), localStorage.setItem('channels', '240'))} title={t('Drag to resize, double-click to reset', 'Przeciągnij, aby zmienić szerokość; dwuklik przywraca zwykłą', 'Arrastra para cambiar el ancho; doble clic para restablecer')} />
      </div>
      <div className={`panes n${shown.length} ${placed.grid}`} style={{ gridTemplateColumns: tracks(size.cols), gridTemplateRows: tracks(size.rows) }}>
        {sideButton('left')}
        {shown.map((p) => {
          const dir = p.config.folder;
          const place = places.indexOf(dir);
          return (
            <div
              // główne okno jest jedno dla wszystkich projektów i pamięta wpisany tekst każdego z nich
              key={web || isMain(dir) ? 'main' : dir}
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
              <Chat title={channelTitle(p)} openMenu={openMenu} active={p === project} accounts={accounts} countLogins={isMain(dir) || web ? setLogins : noLogins} openCard={(kind) => card(dir, kind, true)} dismissReady={() => dismiss(dir)} cards={cards[dir] ?? {}} closeCard={(kind) => (card(dir, kind, false), loginDone(dir, kind, false))} server={servers.find((x) => x.folder === dir)} stopServer={() => invoke('server_stop', { folder: dir }).finally(readServers)} project={p} folders={state.projects.map((x) => x.config.folder)} hidden={channelOf(p) !== 'general'} send={(text, images, reply) => sendTo(p, text, images, undefined, undefined, reply)} select={(name) => update(dir, (now) => ({ ...now, selected: name }))} stopAll={() => stopAll(dir)} answer={(note, text) => answerIn(p, note, text)} />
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
              {BOARDS[p.channel] && (
                <Board
                  title={channelTitle(p)}
                  project={p}
                  channel={p.channel}
                  change={(notes) => setNotes(dir, notes)}
                  answer={(note, text) => answerIn(p, note, text)}
                  run={(note) => runNote(p, note)}
                  openMenu={openMenu}
                />
              )}
              {shown.length > 1 && !isMain(dir) && (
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
              const { right, bottom } = e.currentTarget.getBoundingClientRect();
              setMenu({ x: right, y: bottom + 4, items: () => chatsMenuNow.current() });
            }}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5" /><path d="M12 4v16" /></svg>
          </button>
        )}
        {sideButton('right')}
        {dividers}
      </div>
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
        select={(name) => update(folder, (p) => ({ ...p, selected: name }))}
        openMenu={openMenu}
        editRole={setRole}
        openPage={setRole}
      />
      {web && (
        <>
          <button className="back" aria-label={t('Back', 'Wstecz', 'Atrás')} onClick={() => setScreen(screen === 'team' ? 'chat' : 'list')}>←</button>
          <button className="members" aria-label={t('Team', 'Zespół', 'Equipo')} onClick={() => setScreen('team')}>👥</button>
          {offline && <p className="offline">{offline}</p>}
        </>
      )}
      {!web && <AskReports />}
      {!web && <WhatsNew returning={state.projects.some((p) => p.posts.length > 0)} />}
      {menu && <Menu menu={menu} close={closeMenu} />}
      {addWindow}
      {settings && (
        <Settings project={project} start={settings} busy={agentsBusy} accounts={accounts} recheckAgent={recheckAgent} clis={clis} checkClis={checkClis} updating={updating} waiting={waiting} updateCli={updateCli} close={() => setSettings(false)} />
      )}
      {role === 'start' && <StartWindow openCard={openCard} key={folder} project={project} change={change(folder)} close={() => setRole(undefined)} />}
      {role && role !== 'start' && <RoleWindow openCard={openCard} open={role} config={project.config} host={project.auto} change={change(folder)} close={() => setRole(undefined)} project={web ? undefined : state.projects.find((p) => p.config.folder === s.mainOf(folder)) ?? project} />}
    </div>
  );
}
