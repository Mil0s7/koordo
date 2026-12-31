// Lista zespołu jak na Discordzie: role to grupy, a prawy klik na agencie zmienia rolę i model.
import { invoke } from './invoke.ts';
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react';
import { branchStatus, subscribeBranch, waitingForBranch } from './branchStart.ts';
import { Avatar, Web } from './Chat.tsx';
import { MergeButton } from './ProjectMerge.tsx';
import { ProjectGallery } from './ProjectGallery.tsx';
import { Instagram } from './Instagram.tsx';
import { t } from './i18n.ts';
import { useLayer } from './layers.ts';
import { Confirm, Modal } from './Modal.tsx';
import { ART, BRAND, ICON, Mark, TileMark } from './Mark.tsx';
import type { Item, MenuState } from './Menu.tsx';
import { TechPage, TechRows, techGroups, updateAllLabel, useTech } from './Tech.tsx';
import { Face } from './Face.tsx';
import { askFirst } from './Removals.tsx';
import * as s from './state.ts';
import type { Card } from './ServiceCard.tsx';
import { Workflow } from './Workflow.tsx';
import { web } from './web.ts';
import { editorNote, EditorRow, useConnection } from './EditorConnection.tsx';
import { enabledEditor, editorTitle, projectEditors, setEditor, type Editor } from './editors.ts';
import { effortItems, modelItems } from './pickers.ts';

// AddProject i okno projektu czytają je stąd; źródło jest w pickers.ts, żeby pasek czatu nie tworzył cyklu importów
export { effortItems, modelItems } from './pickers.ts';


/** `original` pusty = nowa rola */
export type RoleDraft = { original?: string; name: string; instructions: string };

// lokalne serwery się nie logują; wybrać można zawsze, a gdy serwer nie działa, powie o tym błąd przy starcie
/** Treść myśli nie mieści się w wierszu agenta, więc jest tam samo „Myśli…”. */
const nowDoing = (step: string) => (s.thought(step) === undefined ? s.stepLabel(step) : t('Thinking…', 'Myśli…', 'Pensando…'));

const local = s.isLocal;

/** Niezainstalowanego też można wybrać: wtedy na czacie pojawia się karta z przyciskiem „Zainstaluj”. */
const pickable = (tool: s.Tool, account?: s.Account) => local(tool) || !!account?.loggedIn || !!account?.missing;

/** Dopisek przy dostawcy, do którego trzeba się zalogować. */
const unavailable = (tool: s.Tool, account?: s.Account) =>
  local(tool) ? '' : account?.missing ? t(' (not installed)', ' (niezainstalowany)', ' (sin instalar)') : t(' (not signed in)', ' (niezalogowany)', ' (sin sesión)');

/** Dopisek przy nazwie dostawcy na liście wyboru. */
export const toolNote = (tool: s.Tool, account?: s.Account) =>
  !account ? t(' (checking…)', ' (sprawdzam…)', ' (comprobando…)') : account.loggedIn ? '' : unavailable(tool, account);

export function addAgentItems(config: s.Config, accounts: s.Accounts, change: (c: s.Config) => void, role = ''): Item[] {
  return s.TOOLS.filter((tool) => s.fits(role, tool)).map((tool) => {
    const account = accounts[tool];
    return {
      label: s.TITLES[tool] + toolNote(tool, account),
      tool,
      disabled: !pickable(tool, account),
      onClick: () =>
        change({ ...config, agents: [...config.agents, { name: s.freeName(config, s.TITLES[tool]), tool, model: '', effort: '', role }] }),
    };
  });
}

/** Listy wyboru agenta: w jego menu i w oknie nowego projektu. */
export const toolItems = (config: s.Config, accounts: s.Accounts, agent: s.Agent, change: (c: s.Config) => void): Item[] =>
  s.TOOLS.filter((tool) => tool === agent.tool || s.fits(agent.role, tool)).map((tool) => ({
    label: s.TITLES[tool] + toolNote(tool, accounts[tool]),
    tool,
    checked: agent.tool === tool,
    disabled: agent.tool !== tool && !pickable(tool, accounts[tool]),
    onClick: () => change(s.switchTool(config, agent, tool)),
  }));

type Props = {
  /** nazwa rozmowy, gdy obok siebie jest ich kilka */
  chat?: string;
  openAccount: () => void;
  chats: s.Project[];
  showPost: (folder: string, post: s.Post) => void;
  /** szerokość ustawiona przeciąganiem */
  width?: number;
  project: s.Project;
  accounts: s.Accounts;
  change: (c: s.Config) => void;
  select: (name: string) => void;
  openMenu: (e: React.MouseEvent, items: MenuState['items']) => void;
  editRole: (draft: RoleDraft) => void;
  openPage: (page: 'workflow' | 'mcp') => void;
  server?: s.Server;
  openCard: (kind: Card) => void;
  toggleServer: (running: boolean) => void;
  removeAgent: (name: string) => void;
};

const FOLDED = 'team-folded';
const foldedSections = (): string[] => JSON.parse(localStorage.getItem(FOLDED) ?? '[]');

/** Sekcja panelu zwijana kliknięciem w nagłówek; wybór jest wspólny dla wszystkich projektów. `empty`: nie ma czego zwijać. */
function Section({ id, title, status, actions, empty, children, ...rest }: { id: string; title: ReactNode; /** widoczne tylko po zwinięciu */ status?: ReactNode; actions?: ReactNode; empty?: boolean; children?: ReactNode } & Omit<HTMLAttributes<HTMLElement>, 'id' | 'title'>) {
  const [folded, setFolded] = useState(() => foldedSections().includes(id));
  const body = useId();
  const toggle = () => {
    const others = foldedSections().filter((x) => x !== id);
    localStorage.setItem(FOLDED, JSON.stringify(folded ? others : [...others, id]));
    setFolded(!folded);
  };
  return (
    <section {...rest}>
      <h3 onContextMenu={(e) => e.preventDefault()}>
        {empty ? <span>{title}</span> : <button type="button" className="section-toggle" aria-expanded={!folded} aria-controls={body} onClick={toggle}>{title}{folded && status}</button>}
        {actions}
      </h3>
      {/* schowane, nie odmontowane: wiersze trzymają stan, np. trwające logowanie */}
      <div id={body} hidden={folded && !empty}>{children}</div>
    </section>
  );
}

export function Team({ chat, chats, showPost, openAccount, width, project, accounts, change, removeAgent, select, openMenu, editRole, openPage, server, toggleServer, openCard }: Props) {
  const { config } = project;
  const [imagesFor, setImagesFor] = useState<string>();
  const root = s.mainOf(config.folder);
  const gallery = !web && imagesFor === root;
  // menu zostaje otwarte po wyborze, więc jego pozycje czytają stan bieżący, a nie z chwili otwarcia
  const live = useRef({ project, accounts, change });
  live.current = { project, accounts, change };

  // recenzję wyłącza też checkbox na jej karcie, a tu można włączyć z powrotem
  const modeItems = (role: string, { ask, fresh, config }: s.Project): Item[] =>
    s.isRole(role, 'reviewer')
      ? [{ label: t('Automatic review', 'Automatyczna recenzja', 'Revisión automática'), checked: !ask, keep: true, onClick: () => void window.dispatchEvent(new CustomEvent('review-mode', { detail: { folder: config.folder, ask: !ask } })) }]
      : s.isRole(role, 'programmer')
      ? [{ label: t('New conversation for each task', 'Nowa rozmowa do każdego zlecenia', 'Conversación nueva para cada tarea'), checked: !!fresh, keep: true, onClick: () => void window.dispatchEvent(new CustomEvent('review-mode', { detail: { folder: config.folder, fresh: !fresh } })) }]
      : [];

  const agentMenu = (opened: s.Agent) => {
    let names = [opened.name];
    return (): Item[] => {
      const { project, accounts, change } = live.current;
      // nowy dostawca zmienia nazwę agenta; stara zostaje na wypadek, gdyby zmiana nie przeszła
      const agent = project.config.folder === config.folder && names.map((name) => project.config.agents.find((a) => a.name === name)).find(Boolean);
      return agent ? agentItems(agent, project, accounts, change, (next) => (names = [next, agent.name])) : [];
    };
  };

  const agentItems = (agent: s.Agent, project: s.Project, accounts: s.Accounts, change: Props['change'], follow: (name: string) => void): Item[] => {
    const { config } = project;
    const stay = (items: Item[]) => items.map((item) => (item === 'sep' ? item : { ...item, keep: true }));
    const set = (part: Partial<s.Agent>) => change({ ...config, agents: config.agents.map((a) => (a === agent ? { ...a, ...part } : a)) });
    const model = (id: string) => set(s.switchModel(accounts, agent, id));
    const account = accounts[agent.tool];
    return [
      { label: t('Send a message', 'Wyślij wiadomość', 'Enviar un mensaje'), onClick: () => select(agent.name) },
      ...(!web && s.signedOut(agent.tool, account) ? [{ label: t('Sign in', 'Zaloguj się', 'Iniciar sesión'), onClick: () => void window.dispatchEvent(new CustomEvent('agent-login', { detail: agent.tool })) }] : []),
      // darmowe modele działają bez konta, więc OpenCode nigdy nie wygląda na wylogowane; zalogować się można zawsze
      ...(!web && agent.tool === 'opencode' && account?.loggedIn ? [{ label: t('Sign in (account or provider)', 'Zaloguj się (konto lub dostawca)', 'Iniciar sesión (cuenta o proveedor)'), onClick: () => void window.dispatchEvent(new CustomEvent('agent-login', { detail: agent.tool })) }] : []),
      ...modeItems(agent.role, project),
      'sep',
      {
        label: t('Role', 'Rola', 'Rol'),
        children: [
          ...config.roles.map((role, i) => ({
            label: s.roleLabel(role.name) + (s.fits(role.name, agent.tool) ? '' : t(' (local models only)', ' (tylko modele lokalne)', ' (solo modelos locales)')),
            color: s.ROLE_COLORS[i % s.ROLE_COLORS.length],
            checked: agent.role === role.name,
            disabled: agent.role !== role.name && !s.fits(role.name, agent.tool),
            keep: true,
            onClick: () => set({ role: agent.role === role.name ? '' : role.name }),
          })),
          'sep',
          { label: t('+ New role…', '+ Nowa rola…', '+ Nuevo rol…'), onClick: () => editRole({ name: '', instructions: '' }) },
        ],
      },
      {
        label: t('Provider', 'Dostawca', 'Proveedor'),
        children: stay(
          toolItems(config, accounts, agent, (next) => {
            follow(next.agents[config.agents.indexOf(agent)].name);
            change(next);
          }),
        ),
      },
      {
        label: 'Model',
        custom: model,
        keep: true,
        children: stay(modelItems(accounts, agent, model)),
      },
      {
        label: t('Effort', 'Wysiłek', 'Esfuerzo'),
        children: stay(effortItems(accounts, agent, (effort) => set({ effort }))),
      },
      ...(s.picksRunner(agent) ? [{
        label: t('Run with', 'Uruchamiaj przez', 'Ejecutar con'),
        children: stay((['opencode', 'qwen'] as const).map((tool) => ({
          label: s.TITLES[tool] + (accounts[tool]?.missing ? unavailable(tool, accounts[tool]) : ''),
          tool,
          checked: s.engineOf(agent) === tool,
          onClick: () => set({ runner: tool === 'qwen' ? tool : undefined }),
        }))),
      }] : []),
      ...(s.canSwitchSubagents(agent.tool) ? [{ label: t('Subagents', 'Podagenci', 'Subagentes'), checked: !!agent.subagents, keep: true, onClick: () => set({ subagents: !agent.subagents }) }] : []),
      'sep',
      {
        label: t('Add a copy (e.g. with another model)', 'Dodaj kopię (np. z innym modelem)', 'Añadir una copia (p. ej. con otro modelo)'),
        onClick: () => change({ ...config, agents: [...config.agents, { ...agent, name: s.freeName(config, s.TITLES[agent.tool]) }] }),
      },
      { label: t('Remove from the team', 'Usuń z zespołu', 'Quitar del equipo'), color: s.RED, onClick: () => removeAgent(agent.name) },
    ];
  };

  const roleMenu = (role: s.Role) => (): Item[] => [
    ...modeItems(role.name, live.current.project),
    { label: t('Add agent', 'Dodaj agenta', 'Añadir agente'), children: addAgentItems(config, accounts, change, role.name) },
    { label: t('Edit role and instructions', 'Edytuj rolę i instrukcję', 'Editar rol e instrucciones'), onClick: () => editRole({ original: role.name, ...role }) },
    {
      label: t('Delete role', 'Usuń rolę', 'Eliminar rol'),
      color: s.RED,
      onClick: () => {
        const { project: { config }, change } = live.current;
        const left = config.agents.filter((a) => a.role === role.name).map((a) => a.name).join(', ');
        // z przeglądarki zmiana i tak nie przejdzie, więc nie ma o co pytać
        if (web) return change(config);
        askFirst({
          title: t(`Delete the role “${s.roleLabel(role.name)}”?`, `Usunąć rolę „${s.roleLabel(role.name)}”?`, `¿Eliminar el rol “${s.roleLabel(role.name)}”?`),
          text: <>
            <p>{t('Its instructions will be permanently deleted. This action cannot be undone.', 'Jej instrukcja zostanie trwale usunięta. Tej operacji nie można cofnąć.', 'Sus instrucciones se eliminarán de forma permanente. Esta acción no se puede deshacer.')}</p>
            {left && <p className="kept">{t(`Agents left without a role: ${left}. They stay in the team.`, `Bez roli zostaną: ${left}. Nadal będą w zespole.`, `Agentes sin rol: ${left}. Seguirán en el equipo.`)}</p>}
          </>,
          go: t('Delete role', 'Usuń rolę', 'Eliminar rol'),
          onGo: () => {
            const { project: { config }, change } = live.current;
            const now = config.roles.find((r) => r.name === role.name);
            if (now) change(s.deleteRole(config, now));
          },
        });
      },
    },
  ];

  /** Trzy kropki: menu otwiera się lewym kliknięciem, pod nimi, żeby niczego nie zasłaniało. */
  const dots = (name: string, items: () => Item[], id?: string) => (
    <button
      type="button"
      id={id}
      className="dots-menu"
      aria-haspopup="menu"
      title={t('Options', 'Opcje', 'Opciones')}
      aria-label={`${t('Options', 'Opcje', 'Opciones')}: ${name}`}
      onClick={(e) => openMenu(e, items)}
    >
      <svg viewBox="0 0 24 24">
        <circle cx="5" cy="12" r="1.8" />
        <circle cx="12" cy="12" r="1.8" />
        <circle cx="19" cy="12" r="1.8" />
      </svg>
    </button>
  );

  // przeciągany agent i miejsce, w które trafi po upuszczeniu
  const [dragged, setDragged] = useState<string>();
  const [spot, setSpot] = useState<{ role: string; at?: { name: string; after: boolean } }>();
  const drop = (role: string, at?: s.Agent) => ({
    onDragOver: (e: React.DragEvent) => {
      const agent = config.agents.find((a) => a.name === dragged);
      if (!agent) return;
      e.stopPropagation();
      if (role && agent.role !== role && !s.fits(role, agent.tool)) return setSpot(undefined);
      e.preventDefault();
      const box = e.currentTarget.getBoundingClientRect();
      const next = { role, ...(at && { at: { name: at.name, after: e.clientY > box.top + box.height / 2 } }) };
      if (JSON.stringify(next) !== JSON.stringify(spot)) setSpot(next);
    },
    onDrop: (e: React.DragEvent) => {
      if (!dragged) return;
      e.preventDefault();
      e.stopPropagation();
      if (spot) change(s.moveAgent(config, dragged, spot.role, spot.at));
      setDragged(undefined);
      setSpot(undefined);
    },
  });
  const roleClass = (role: string) => (dragged && spot?.role === role ? 'drop' : undefined);

  const branch = useSyncExternalStore(subscribeBranch, () => branchStatus(config.folder));
  const member = (agent: s.Agent) => {
    const account = accounts[agent.tool];
    const chat = project.chats[agent.name];
    const working = chat?.run !== undefined;
    const color = s.agentColor(config, agent.name);
    const about = branch && waitingForBranch(chat?.run)
      ? branch.busy ? t('Preparing branch…', 'Przygotowuję gałąź…', 'Preparando rama…') : t('Waiting for your decision', 'Czeka na decyzję', 'Espera tu decisión')
      : working
      ? nowDoing(s.liveSteps(s.engineOf(agent), chat.steps, chat.live).now)
      : account && !account.loggedIn
        ? unavailable(agent.tool, account).replace(/^ \(|\)$/g, '')
        : !account
          ? '' // modele jeszcze się ładują; surowa nazwa migałaby, zanim dojdzie ładna
          : s.modelGone(agent, account)
            ? t('sign in to use this model', 'zaloguj się, by użyć modelu', 'inicia sesión para usarlo')
          : [s.modelLabel(accounts, agent) || t('default model', 'model domyślny', 'modelo predeterminado'), agent.effort].filter(Boolean).join(' · ');
    // numer zamiast nazwy: zmiana dostawcy zmienia nazwę, a fokus ma wrócić do tego samego wiersza
    const at = config.agents.indexOf(agent);
    return (
      <div className="member-row" key={at} {...drop(agent.role, agent)}>
        <button
          id={`agent-${at}`}
          className={['member', project.selected === agent.name && 'active', dragged === agent.name && 'dragged', dragged !== agent.name && spot?.at?.name === agent.name && (spot.at.after ? 'drop-after' : 'drop-before')].filter(Boolean).join(' ')}
          // z klawiatury to samo robi „Rola” w menu agenta
          draggable={!web}
          onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; setDragged(agent.name); }}
          onDragEnd={() => { setDragged(undefined); setSpot(undefined); }}
          // na telefonie nie ma prawego przycisku: drugie dotknięcie wybranego otwiera jego menu
          onClick={(e) => (web && project.selected === agent.name ? openMenu(e, agentMenu(agent)) : select(agent.name))}
          onContextMenu={(e) => openMenu(e, agentMenu(agent))}
        >
          <span className="badge">
            <Avatar name={agent.name} color={color} tool={s.logoOf(agent)} size={26} />
            <i className={working ? 'dot busy' : account?.loggedIn && !s.modelGone(agent, account) ? 'dot on' : 'dot'} />
          </span>
          <span className="who">
            <b style={{ color }}>{agent.name}</b>
            <small>{about}</small>
          </span>
        </button>
        {dots(agent.name, agentMenu(agent), `agent-${at}-options`)}
      </div>
    );
  };

  // zwinięta rola nadal pokazuje, że ktoś w niej pracuje
  const busy = (agents: s.Agent[]) => {
    const label = t('Working', 'Pracuje', 'Trabajando');
    return agents.some((a) => project.chats[a.name]?.run !== undefined) && <i className="dot busy" role="img" title={label} aria-label={label} />;
  };
  const free = config.agents.filter((a) => !config.roles.some((r) => r.name === a.role));
  const [standard, setStandard] = useState<s.Role[]>([]);
  // na telefonie zespołu się nie zmienia
  useEffect(() => void (web || invoke<s.Role[]>('default_roles').then(setStandard, () => {})), []);
  return (
    <aside className="team" style={{ width }}>
      <div className="header team-switch">
        <button aria-pressed={!gallery} onClick={() => setImagesFor(undefined)}>{t('Team', 'Zespół', 'Equipo')}</button>
        {!web && <button aria-pressed={gallery} onClick={() => setImagesFor(root)}>{t('Images', 'Obrazy', 'Imágenes')}</button>}
        {!gallery && chat && <small title={chat}>{chat}</small>}
      </div>
      {gallery && <ProjectGallery key={root} chats={chats} showPost={showPost} />}
      <div hidden={gallery}>
      {config.roles.map((role, i) => {
        const members = config.agents.filter((a) => a.role === role.name);
        return (
          <Section key={role.name} id={`role:${role.name}`} className={roleClass(role.name)} {...drop(role.name)} empty={!members.length} title={<>{s.roleLabel(role.name)} — {members.length}</>} status={busy(members)} actions={dots(s.roleLabel(role.name), roleMenu(role), `role-${i}-options`)}>
            {members.map(member)}
          </Section>
        );
      })}
      {free.length > 0 && (
        <Section id="role:" className={roleClass('')} {...drop('')} title={<>{t('No role', 'Bez roli', 'Sin rol')} — {free.length}</>} status={busy(free)}>
          {free.map(member)}
        </Section>
      )}
      {s.missingRoles(config, standard).map((role) => (
        <button key={role.name} className="restore" onClick={() => change(s.restoreRole(config, standard, role))}>
          ↺ {t('Restore role', 'Przywróć rolę', 'Restaurar rol')}: {s.roleLabel(role.name)}
        </button>
      ))}
      {/* klucz to projekt, nie rozmowa: przy zmianie rozmowy wiersze zostają, a świeże dane je podmieniają */}
      <Mcp key={`mcp ${s.mainOf(config.folder)}`} openAccount={openAccount} config={config} change={change} server={server} toggleServer={toggleServer} openCard={openCard} openPage={openPage} dots={dots} />
      <Folders project={project} change={change} />
      <Skills key={`skills ${s.mainOf(config.folder)}`} folder={config.folder} />
      </div>
    </aside>
  );
}

/** Sama domena do podpisu wiersza: bez https i ukośnika na końcu. */
const host = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '');

const playIcon = <path d="M4.5 3l9 5-9 5z" />;

/** Akcja wiersza usługi jako ikona; opis w podpowiedzi i dla czytników ekranu. */
function Act({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="act launch" title={label} aria-label={label} onClick={onClick}>
      <svg viewBox="0 0 16 16" aria-hidden="true">{playIcon}</svg>
    </button>
  );
}

/** Hub MCP: serwery z plików projektu, wspólne dla całego zespołu. Domyślnie wyłączone. */
function Mcp({ config, change, server, toggleServer, openCard, openPage, openAccount, dots }: { config: s.Config; change: (c: s.Config) => void; dots: (name: string, items: () => Item[]) => React.ReactNode } & Pick<Props, 'server' | 'toggleServer' | 'openCard' | 'openPage' | 'openAccount'>) {
  const [all, setServers] = useState<s.McpServer[]>([]);
  // z innych programów na tym komputerze i z dostępnych wszędzie tylko te, które tu włączono; resztę pokazuje okno MCP
  const servers = all.filter((m) => (!m.found || config.mcp.includes(m.name)) && !s.isWaiting(m, config.mcp));
  // sam zainstalowany edytor nie należy jeszcze do projektu; włącza się go w oknie MCP
  const apps = web ? [] : projectEditors(all, config.mcp).filter((editor) => enabledEditor(config.mcp, editor));
  const [repo, setRepo] = useState<string | null>(null);
  const [code, setCode] = useState<'github' | 'gitlab'>('github');
  const [hosted, setHosted] = useState<string | null>(null);
  const [vercelUrl, setVercelUrl] = useState<string | null>(null);
  const [netlify, setNetlify] = useState<string | null>(null);
  const [railway, setRailway] = useState<string | null>(null);
  const [sentry, setSentry] = useState<{ org: string | null; project: string | null } | null>(null);
  const [base, setBase] = useState<{ prepared: boolean; linked: { id: string; name: string } | null }>({ prepared: false, linked: null });
  const [mail, setMail] = useState({ prepared: false, connected: false });
  const [pay, setPay] = useState({ prepared: false, connected: false });
  const [ui, setUi] = useState({ prepared: false, connected: false });
  const [db, setDb] = useState({ prepared: false, connected: false });
  const [models, setModels] = useState({ prepared: false, connected: false });
  const [fire, setFire] = useState<{ connected: boolean; project?: string | null }>({ connected: false });
  const [forge, setForge] = useState({ prepared: false, connected: false });
  const [film, setFilm] = useState({ prepared: false, connected: false });
  const [site, setSite] = useState<{ config: boolean; url: string | null; turnstile?: boolean }>({ config: false, url: null });
  useEffect(() => {
    let stale = false;
    const folder = config.folder;
    const get = <T,>(command: string, fallback: T) => invoke<T>(command, { folder }).catch(() => fallback);
    // wszystko naraz, żeby wiersze nie doskakiwały po jednym
    const read = () =>
      void Promise.all([
        get<s.McpServer[]>('mcp_servers', []),
        get<string | null>('github', null),
        get<string | null>('vercel', null),
        get<string | null>('vercel_site', null),
        get<string | null>('netlify', null),
        get<string | null>('railway', null),
        get<{ org: string | null; project: string | null } | null>('sentry', null),
        get<{ config: boolean; url: string | null; turnstile?: boolean }>('cloudflare', { config: false, url: null }),
        get('resend_status', { prepared: false, connected: false }),
        get('stripe_status', { prepared: false, connected: false }),
        get('magic_status', { prepared: false, connected: false }),
        get('neon_status', { prepared: false, connected: false }),
        get('meshy_status', { prepared: false, connected: false }),
        get<{ connected: boolean; project?: string | null }>('firebase_status', { connected: false }),
        get('forgegui_status', { prepared: false, connected: false }),
        get('higgsfield_status', { prepared: false, connected: false }),
        get<string | null>('gitlab', null),
        get<{ prepared: boolean; linked: { id: string; name: string } | null }>('supabase_linked', { prepared: false, linked: null }),
      ]).then(([servers, repo, hosted, vercelUrl, netlify, railway, sentry, site, mail, pay, ui, db, models, fire, forge, film, lab, base]) => {
        if (stale) return;
        setServers(servers);
        setRepo(repo ?? lab);
        setCode(lab ? 'gitlab' : 'github');
        setHosted(hosted);
        setVercelUrl(vercelUrl);
        setNetlify(netlify);
        setRailway(railway);
        setSentry(sentry);
        setSite(site);
        setMail(mail);
        setPay(pay);
        setUi(ui);
        setDb(db);
        setModels(models);
        setFire(fire);
        setForge(forge);
        setFilm(film);
        setBase(base);
      });
    read();
    // pliki projektu mogły się zmienić, gdy okno było w tle
    window.addEventListener('focus', read);
    window.addEventListener('project-changed', read);
    return () => {
      stale = true;
      window.removeEventListener('focus', read);
      window.removeEventListener('project-changed', read);
    };
  }, [config.folder]);

  // adres sprzed ustalania domeny zamieniamy na domenę produkcyjną, raz na projekt
  // dopóki Vercel nie odpowie, nie piszemy „niewdrożone”
  const [asking, setAsking] = useState(true);
  useEffect(() => {
    let stale = false;
    setAsking(true);
    invoke<string | null>('vercel_refresh', { folder: config.folder })
      .then((domain) => !stale && domain && setVercelUrl(domain))
      .finally(() => !stale && setAsking(false));
    return () => {
      stale = true;
    };
  }, [config.folder]);

  const techs = useTech(config.folder);
  const cloudflare = site.config || !!site.turnstile;
  const amplifyApp = all.find(server => server.name === 'amplify' && server.cloud_project);
  const googleProject = all.find(server => server.name === 'gcloud' && server.cloud_project)?.cloud_project;
  // GitHub ma swój wiersz zawsze, więc sekcja „Projekt” też jest zawsze
  const project = (
    <Section id="project" className="services" title={t('Project', 'Projekt', 'Proyecto')} actions={
        <button type="button" className="dots-menu" title={t('Workflow', 'Przepływ pracy', 'Flujo de trabajo')} aria-label={t('Workflow', 'Przepływ pracy', 'Flujo de trabajo')} aria-haspopup="dialog" onClick={() => openPage('workflow')}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="5" cy="12" r="1.8" />
            <circle cx="12" cy="12" r="1.8" />
            <circle cx="19" cy="12" r="1.8" />
          </svg>
        </button>
    }>
      {server && (
        <div className="mcp repo" title={server.error ?? server.script}>
          <span className="service">
            <Face folder={config.folder} fallback={<i className={server.running ? 'dot on' : 'dot'} />} />
          </span>
          <span className="who">
            <b>{server.kind === 'site' ? t('Site', 'Strona', 'Sitio') : server.kind === 'game' ? t('Game', 'Gra', 'Juego') : t('App', 'Aplikacja', 'Aplicación')}</b>
            <small>
              {server.kind === 'game' ? (
                t('open in Studio', 'otwórz w Studio', 'abrir en Studio')
              ) : server.ready ? (
                t('running', 'działa', 'en marcha')
              ) : server.installing ? (
                t('installing…', 'instaluje paczki…', 'instalando…')
              ) : server.running && server.kind === 'app' ? (
                t('compiling…', 'kompiluje…', 'compilando…')
              ) : server.running ? (
                t('starting…', 'startuje…', 'arrancando…')
              ) : server.error ? (
                t('did not start (hover)', 'nie wstała (najedź)', 'no arrancó (pasa el ratón)')
              ) : (
                t('off', 'wyłączona', 'apagado')
              )}
            </small>
          </span>
          {server.url && <Web url={server.url} />}
          <button
            className={server.running ? 'run stop' : 'run'}
            title={server.running ? t('Stop', 'Zatrzymaj', 'Parar') : t('Run', 'Uruchom', 'Ejecutar')}
            aria-label={server.running ? `${t('Stop', 'Zatrzymaj', 'Parar')}: ${server.script}` : `${t('Run', 'Uruchom', 'Ejecutar')}: ${server.script}`}
            onClick={() => toggleServer(server.running)}
          >
            <svg viewBox="0 0 16 16">
              {server.running ? <rect x="3.5" y="3.5" width="9" height="9" rx="1.5" /> : playIcon}
            </svg>
          </button>
        </div>
      )}
      <MergeButton open={() => openCard('merge')} />
      {/* bez repozytorium wiersz i tak jest: „Wyślij” otwiera kartę, która prowadzi przez instalację, logowanie i wysyłkę */}
      {repo ? (
        <div className="mcp repo">
          <span className="open" title={`${code}.com/${repo}`}>
            <span className="service"><Mark service={code} /></span>
            <span className="who">
              <b>{code === 'gitlab' ? 'GitLab' : 'GitHub'}</b>
              <small>{repo.split('/').pop()}</small>
            </span>
          </span>
          <Web url={`https://${code}.com/${repo}`} />
          <Act label={t('Manage', 'Zarządzaj', 'Gestionar')} onClick={() => openCard(code)} />
        </div>
      ) : (
        <div className="mcp repo">
          <span className="open">
            <span className="service"><Mark service="github" /></span>
            <span className="who">
              <b>GitHub</b>
              <small>{t('not sent', 'niewysłane', 'sin enviar')}</small>
            </span>
          </span>
          <Act label={t('Send', 'Wyślij', 'Enviar')} onClick={() => openCard('github')} />
        </div>
      )}
      {!web && <Instagram folder={s.mainOf(config.folder)} openAccount={openAccount} />}
      {apps.map((editor) => (
        <EditorRow key={editor} editor={editor} enabled={enabledEditor(config.mcp, editor)} open={() => openCard(editor)} />
      ))}
      {(hosted !== null || vercelUrl !== null) && (
        <div className="mcp repo">
          <span className="open" title={vercelUrl ?? undefined}>
            <span className="service"><Mark service="vercel" /></span>
            <span className="who">
              <b>Vercel</b>
              <small>{vercelUrl === null && asking ? t('checking…', 'sprawdzam…', 'comprobando…') : vercelUrl === null ? t('not deployed', 'niewdrożone', 'sin desplegar') : vercelUrl ? host(vercelUrl) : t('deployed', 'wdrożone', 'desplegado')}</small>
            </span>
          </span>
          {vercelUrl && <Web url={vercelUrl} />}
          <Act label={vercelUrl === null ? t('Deploy', 'Wdróż', 'Desplegar') : t('Manage', 'Zarządzaj', 'Gestionar')} onClick={() => openCard('vercel')} />
        </div>
      )}
      {netlify !== null && (
        <div className="mcp repo">
          <span className="open" title={netlify || undefined}>
            <span className="service"><Mark service="netlify" /></span>
            <span className="who">
              <b>Netlify</b>
              <small>{netlify ? host(netlify) : t('not deployed', 'niewdrożone', 'sin desplegar')}</small>
            </span>
          </span>
          {netlify && <Web url={netlify} />}
          <Act label={netlify ? t('Manage', 'Zarządzaj', 'Gestionar') : t('Deploy', 'Wdróż', 'Desplegar')} onClick={() => openCard('netlify')} />
        </div>
      )}
      {railway !== null && (
        <div className="mcp repo">
          <span className="open" title={railway || undefined}>
            <span className="service"><Mark service="railway" /></span>
            <span className="who">
              <b>Railway</b>
              <small>{railway ? host(railway) : t('not deployed', 'niewdrożone', 'sin desplegar')}</small>
            </span>
          </span>
          {railway && <Web url={railway} />}
          <Act label={railway ? t('Manage', 'Zarządzaj', 'Gestionar') : t('Deploy', 'Wdróż', 'Desplegar')} onClick={() => openCard('railway')} />
        </div>
      )}
      {sentry !== null && (
        <div className="mcp repo">
          <span className="open" title={t('Reads unresolved errors from Sentry. The token stays on this computer.', 'Czyta nierozwiązane błędy z Sentry. Token zostaje na tym komputerze.', 'Lee los errores sin resolver de Sentry. El token se queda en este equipo.')}>
            <span className="service"><Mark service="sentry" /></span>
            <span className="who">
              <b>Sentry</b>
              <small>{sentry.project?.replace('*', t('all projects', 'wszystkie projekty', 'todos los proyectos')) ?? t('errors', 'błędy', 'errores')}</small>
            </span>
          </span>
          {sentry.org && <Web url={`https://sentry.io/organizations/${sentry.org}/issues/`} />}
          <Act label={t('Check errors', 'Sprawdź błędy', 'Ver errores')} onClick={() => openCard('sentry')} />
        </div>
      )}
      {cloudflare && (
        <div className="mcp repo">
          <span className="open" title={site.url ?? undefined}>
            <span className="service"><Mark service="cloudflare" /></span>
            <span className="who">
              <b>Cloudflare</b>
              <small>{!site.config ? 'Turnstile' : site.url === null ? t('not deployed', 'niewdrożone', 'sin desplegar') : site.url ? host(site.url) : t('deployed', 'wdrożone', 'desplegado')}</small>
            </span>
          </span>
          {!site.config && <Web url="https://dash.cloudflare.com/?to=/:account/turnstile" />}
          {site.url && <Web url={site.url} />}
          <Act
            label={t('Open Cloudflare in chat', 'Otwórz Cloudflare w czacie', 'Abrir Cloudflare en el chat')}
            onClick={() => openCard('cloud')}
          />
        </div>
      )}
      {googleProject && (
        <div className="mcp repo">
          <span className="open" title={googleProject}>
            <span className="service"><Mark service="gcloud" /></span>
            <span className="who">
              <b>Google Cloud</b>
              <small>{googleProject}</small>
            </span>
          </span>
          <Web url={`https://console.cloud.google.com/home/dashboard?project=${encodeURIComponent(googleProject)}`} />
          <Act label={t('Google Cloud settings', 'Ustawienia Google Cloud', 'Ajustes de Google Cloud')} onClick={() => openCard('gcloud')} />
        </div>
      )}
      {amplifyApp && (
        <div className="mcp repo amplify">
          <span className="open" title={amplifyApp.site || amplifyApp.cloud_project}>
            <span className="service"><Mark service="amplify" /></span>
            <span className="who">
              <b>AWS Amplify</b>
              <small>{amplifyApp.cloud_project}</small>
            </span>
          </span>
          {amplifyApp.site && <Web url={amplifyApp.site} />}
          <Act label={t('Manage', 'Zarządzaj', 'Gestionar')} onClick={() => openCard('amplify')} />
        </div>
      )}
      {(fire.connected || all.some((server) => server.name === 'firebase' && server.auto)) && (
        <div className="mcp repo">
          <span className="open" title={fire.project ?? undefined}>
            <span className="service"><Mark service="firebase" /></span>
            <span className="who">
              <b>Firebase</b>
              <small>{fire.connected ? fire.project : t('not connected', 'niepołączone', 'sin conectar')}</small>
            </span>
          </span>
          {fire.connected && <Web url={`https://console.firebase.google.com/project/${fire.project}`} />}
          <Act label={fire.connected ? t('Manage', 'Zarządzaj', 'Gestionar') : t('Connect', 'Połącz', 'Conectar')} onClick={() => openCard('firebase')} />
        </div>
      )}
      {(base.prepared || base.linked) && (
        <div className="mcp repo">
          <span className="open">
            <span className="service"><Mark service="supabase" /></span>
            <span className="who">
              <b>Supabase</b>
              <small>{base.linked?.name ?? t('not connected', 'niepołączone', 'sin conectar')}</small>
            </span>
          </span>
          {base.linked && <Web url={`https://supabase.com/dashboard/project/${base.linked.id}`} />}
          <Act label={base.linked ? t('Manage', 'Zarządzaj', 'Gestionar') : t('Connect', 'Połącz', 'Conectar')} onClick={() => openCard('supabase')} />
        </div>
      )}
      {([
        ['resend', 'Resend', mail, 'https://resend.com/emails', t('e-mail', 'e-maile', 'correo')],
        ['stripe', 'Stripe', pay, 'https://dashboard.stripe.com', t('payments', 'płatności', 'pagos')],
        ['magic', '21st.dev', ui, 'https://21st.dev', t('UI components', 'komponenty UI', 'componentes UI')],
        ['neon', 'Neon', db, 'https://console.neon.tech', t('database', 'baza danych', 'base de datos')],
        ['meshy', 'Meshy AI', models, 'https://www.meshy.ai', t('3D models', 'modele 3D', 'modelos 3D')],
        ['forgegui', 'ForgeGUI', forge, 'https://forgegui.com', t('game graphics', 'grafika do gier', 'gráficos para juegos')],
        ['higgsfield', 'Higgsfield', film, 'https://higgsfield.ai', t('images and video', 'zdjęcia i wideo', 'imágenes y vídeo')],
      ] as const).map(([kind, name, state, url, what]) => (state.prepared || state.connected) && (
        <div className="mcp repo" key={kind}>
          <span className="open">
            <span className="service"><Mark service={kind} /></span>
            <span className="who">
              <b>{name}</b>
              <small>{state.connected ? what : t('not connected', 'niepołączone', 'sin conectar')}</small>
            </span>
          </span>
          {state.connected && <Web url={url} />}
          <Act label={state.connected ? t('Manage', 'Zarządzaj', 'Gestionar') : t('Connect', 'Połącz', 'Conectar')} onClick={() => openCard(kind)} />
        </div>
      ))}
    </Section>
  );
  const tech = techs.stack.length ? (
    <Section id="tech" className="services" title={
        <>
          {t('Technologies', 'Technologie', 'Tecnologías')}
          {techs.outdated.length > 0 && <span className="outdated" title={t('Technologies with a newer version', 'Technologie z nowszą wersją', 'Tecnologías con una versión más nueva')}>{techs.outdated.length}</span>}
        </>
      } actions={dots(t('Technologies', 'Technologie', 'Tecnologías'), () => [
          { label: updateAllLabel(techs.outdated.length), disabled: !techs.outdated.length || !!techs.updating, onClick: () => techs.update(techs.outdated) },
        ])}>
      <TechRows tech={techs} />
    </Section>
  ) : null;
  const row = mcpRow({ config, change });
  const mcp = servers.length > 0 || !web ? (
    <Section id="mcp" className="services" title="MCP" empty={servers.every((m) => m.builtin)} actions={
        <button type="button" className="dots-menu" title="MCP" aria-label="MCP" aria-haspopup="dialog" onClick={() => openPage('mcp')}>
          <svg viewBox="0 0 24 24">
            <circle cx="5" cy="12" r="2" />
            <circle cx="12" cy="12" r="2" />
            <circle cx="19" cy="12" r="2" />
          </svg>
        </button>
    }>
      {servers.filter((m) => !m.builtin).map(row)}
    </Section>
  ) : null;
  return (
    <>
      {project}
      {tech}
      {mcp}
    </>
  );
}

/** Foldery spoza projektu, których ścieżki wpisałeś na czacie. Wyłącznik odbiera je agentom od następnej wiadomości. */
function Folders({ project: { config, posts }, change }: { project: s.Project; change: (c: s.Config) => void }) {
  const named = useMemo(() => JSON.stringify(s.mentionedFolders(posts, '')), [posts]);
  const [dirs, setDirs] = useState<string[]>([]);
  useEffect(() => {
    let current = true;
    const got = (list: string[]) => current && setDirs(list);
    setDirs([]);
    if (named !== '[]') invoke<string[]>('shared_folders', { folder: config.folder, dirs: JSON.parse(named) }).then(got, () => got([]));
    return () => void (current = false);
  }, [config.folder, named]);

  if (!dirs.length) return null;
  const closed = config.closed ?? [];
  return (
    <Section id="folders" className="services" title={t('Shared folders', 'Udostępnione foldery', 'Carpetas compartidas')}>
      {dirs.map((dir) => {
        const key = s.folderKey(dir);
        const on = !closed.includes(key);
        return (
          <label className="mcp" key={key} title={`${dir}\n\n${t('On: agents get this folder to read. Write its full path in a message to add another one.', 'Włączony: agenci dostają ten folder do czytania. Kolejny dodasz, wpisując jego pełną ścieżkę w wiadomości.', 'Activada: los agentes reciben esta carpeta para leerla. Para añadir otra, escribe su ruta completa en un mensaje.')}`}>
            <span className="service">
              <svg className="globe" viewBox="0 0 16 16"><path d="M1.8 12.6V3.4h4.4l1.6 1.8h6.4v7.4z" /></svg>
            </span>
            <span className="who">
              <b>{dir.split(/[\\/]/).filter(Boolean).at(-1)}</b>
              <small>{dir}</small>
            </span>
            <input type="checkbox" role="switch" checked={on} onChange={() => change({ ...config, closed: on ? [...closed, key] : closed.filter((k) => k !== key) })} />
          </label>
        );
      })}
    </Section>
  );
}

/** Skille z folderów narzędzi; zwinięte, bo globalnych bywa dużo. */
function Skills({ folder }: { folder: string }) {
  const [skills, setSkills] = useState<s.Skill[]>([]);
  useEffect(() => {
    const read = () => invoke<s.Skill[]>('project_skills', { folder }).then(setSkills, () => setSkills([]));
    read();
    window.addEventListener('focus', read);
    return () => window.removeEventListener('focus', read);
  }, [folder]);

  if (!skills.length) return null;
  const group = (title: string, list: s.Skill[]) =>
    list.length > 0 && (
      <details className="skills">
        <summary>
          {title} <small>{list.length}</small>
        </summary>
        {list.map((skill) => (
          <div key={skill.name} title={skill.description}>
            {skill.name}
          </div>
        ))}
      </details>
    );
  return (
    <Section id="skills" className="services" title={t('Skills', 'Skille', 'Skills')}>
      {group(t('In the project', 'W projekcie', 'En el proyecto'), skills.filter((x) => x.project))}
      {group(t('Global', 'Globalne', 'Globales'), skills.filter((x) => !x.project))}
    </Section>
  );
}

type McpProps = { config: s.Config; change: (c: s.Config) => void };
// kafel „Do podłączenia” otwiera kartę usługi w czacie
const CARD: Partial<Record<s.Service, Card>> = { cloudflare: 'cloud', github: 'github', gitlab: 'gitlab', supabase: 'supabase', vercel: 'vercel', netlify: 'netlify', railway: 'railway', sentry: 'sentry', resend: 'resend', stripe: 'stripe', magic: 'magic', neon: 'neon', meshy: 'meshy', forgegui: 'forgegui', higgsfield: 'higgsfield', roblox: 'roblox', blender: 'blender', comfyui: 'comfyui', firebase: 'firebase', amplify: 'amplify' };

/** Karta, którą podłączymy usługę; gcloud nie ma wpisu w CARD, ale ma własną kartę. */
export const cardOf = (k: s.Service): Card | undefined => (k === 'gcloud' ? 'gcloud' : CARD[k]);
/** Usługi startera po zmianach w oknie startowym. Tych bez karty (np. shadcn/ui) nie da się tam odznaczyć, więc zostają. */
export const chosenServices = (from: s.Service[], picked: Card[]): s.Service[] => {
  const on = (k: s.Service) => picked.includes(cardOf(k)!);
  return [...from.filter((k) => !cardOf(k) || on(k)), ...(Object.keys(s.SERVICES) as s.Service[]).filter((k) => !from.includes(k) && on(k))];
};

// te podłącza się w ich własnym programie, więc kafel prowadzi do instrukcji
const GUIDE: Partial<Record<s.Service, string>> = { figma: 'https://help.figma.com/hc/en-us/articles/32132100833559', shopify: 'https://shopify.dev/docs/apps/build/scaffold-app' };

// nowy projekt: te usługi idą pierwsze, a po nich cała reszta z SERVICES, więc nowa integracja pojawi się tu sama
const START: s.Service[] = ['github', 'supabase', 'neon', 'firebase', 'stripe', 'resend', 'magic'];

/** Czy na tym komputerze jest już konto tej usługi; brak odpowiedzi to „nie wiadomo”. */
const signedIn = async (kind: Card, folder: string): Promise<boolean> => {
  if (kind === 'github' || kind === 'gitlab') return !!(await invoke<{ account: string | null }>('repo_status', { site: kind, folder })).account;
  if (kind === 'vercel') return invoke<boolean>('vercel_logged_in', { folder });
  if (kind === 'supabase') return !!(await invoke<{ projects: unknown }>('supabase_status', { folder })).projects;
  const status = await invoke<{ loggedIn?: boolean; logged_in?: boolean }>(`${kind}_status`, { folder });
  return !!(status.loggedIn ?? status.logged_in);
};

/** Gałąź pod napisem w menu: skok do sekcji strony. */
function Branch({ items, open }: { items: { id: string; name: string }[]; open: () => void }) {
  return (
    <ul className="branch">
      {items.map(({ id, name }) => (
        <li key={id}><button type="button" onClick={() => (open(), setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50))}>{name}</button></li>
      ))}
    </ul>
  );
}

function EditorTile({ editor, enabled, flip }: { editor: Editor; enabled: boolean; flip: (on: boolean) => void }) {
  const { online, label } = useConnection(editor, enabled);
  return <label title={editorNote(editor)}>
    <Tile service={editor} title={editorTitle[editor]} hint={online && enabled ? t('Connected', 'Połączono', 'Conectado') : label}>
      <input type="checkbox" role="switch" checked={enabled} onChange={(e) => flip(e.target.checked)} />
    </Tile>
  </label>;
}

const MCP_SECTIONS = () => [
  { id: 'project-editors', name: t('Project applications', 'Aplikacje projektu', 'Aplicaciones del proyecto') },
  { id: 'mcp-project', name: t('Project', 'Projekt', 'Proyecto') },
  { id: 'mcp-builtin', name: t('Built-in tools', 'Wbudowane narzędzia', 'Herramientas integradas') },
  { id: 'mcp-found', name: t('Found on this computer', 'Znalezione na tym komputerze', 'Encontrados en este equipo') },
  { id: 'mcp-more', name: t('Available to connect', 'Do podłączenia', 'Disponibles para conectar') },
];

/** `start`: krok po utworzeniu projektu, z najczęstszymi usługami na początku. Tam kafle się zaznacza (`picked`), a `openCard` przełącza wybór; poza nim otwiera kartę usługi w czacie. */
function McpPage({ config, change, project, start, picked, openCard, openAccount }: McpProps & { openAccount: () => void; project?: s.Project; start?: boolean; picked?: Card[]; openCard: (kind: Card) => void }) {
  const [logged, setLogged] = useState<Partial<Record<Card, boolean>>>({});
  const [servers, setServers] = useState<s.McpServer[] | null>();
  useEffect(() => {
    let stale = false;
    invoke<s.McpServer[]>('mcp_servers', { folder: config.folder })
      .then((list) => !stale && setServers(list), () => !stale && setServers(null));
    // każde konto osobno, bo niektóre programy odpowiadają kilka sekund
    if (project) for (const kind of new Set(Object.values(CARD))) signedIn(kind, project.config.folder).then((yes) => !stale && setLogged((all) => ({ ...all, [kind]: yes })), () => {});
    return () => { stale = true; };
  }, [config.folder]);

  const row = mcpRow({ config, change }, true);
  const group = (id: string, title: string, list: s.McpServer[]) => list.length > 0 && (
    <section id={id}>
      <h3>{title}</h3>
      <div className="mcp-grid">{list.map(row)}</div>
    </section>
  );
  // wszystkie usługi, które Koordo umie podłączyć; te bez serwera czekają na podłączenie w swojej karcie.
  const missing = (Object.keys(s.SERVICES) as s.Service[]).filter((k) => servers && !servers.some((m) => !m.found && s.serviceOf(m) === k));
  // usługa z własną kartą podłącza się przez nią, bo cudze ustawienia nie niosą logowania; Blender, ComfyUI i Roblox Studio obywają się bez logowania w Koordo, więc działają też z cudzych
  const found = servers?.filter((m) => m.found && (['blender', 'comfyui', 'roblox'].includes(s.serviceOf(m)!) || !CARD[s.serviceOf(m)!])) ?? [];
  const apps = !start && project && !web && servers ? projectEditors(servers, []) : [];
  const waiting = servers?.filter((m) => !apps.some((a) => a === m.name) && s.isWaiting(m, start ? [] : config.mcp)) ?? []; // na starcie włączony kafel zostaje na swoim miejscu
  const hint = (k: s.Service) => {
    if (k === 'gcloud') return t('Choose a project', 'Wybierz projekt', 'Elige un proyecto');
    if (k === 'blender') return t('needs Blender', 'wymaga Blendera', 'requiere Blender');
    if (k === 'comfyui') return t('needs ComfyUI', 'wymaga ComfyUI', 'requiere ComfyUI');
    if (k === 'roblox') return t('needs Studio', 'wymaga Studio', 'requiere Studio');
    if (k === 'figma') return t('needs the Figma app', 'wymaga aplikacji Figma', 'requiere la app de Figma');
    if (!CARD[k]) return t('detected in the project', 'wykrywane w projekcie', 'se detecta en el proyecto');
    const yes = logged[CARD[k]!];
    return yes === undefined ? t('not connected', 'niepodłączone', 'sin conectar') : yes ? t('signed in · connect', 'zalogowano · podłącz', 'sesión iniciada · conectar') : t('sign in', 'zaloguj się', 'iniciar sesión');
  };
  const choice = (k: s.Service) => {
    const kind = k === 'gcloud' ? 'gcloud' : CARD[k]!;
    const on = !!picked?.includes(kind);
    return (
      <label key={k}>
        <Tile service={k} title={k === 'gcloud' ? 'Google Cloud' : s.serverTitle({ name: k, target: '' })} hint={hint(k)}>
          <input type="checkbox" role="switch" checked={on} onChange={() => openCard(kind)} />
        </Tile>
      </label>
    );
  };
  const tile = (k: s.Service) => k === 'instagram' ? (
    project && !web && <Instagram key={k} folder={s.mainOf(config.folder)} openAccount={openAccount}
      trigger={(open, hint) => <Tile service={k} title="Instagram" hint={hint} onClick={open} />} />
  ) : k === 'gcloud' ? (
    <Tile key={k} service={k} title="Google Cloud" hint={hint(k)} onClick={() => openCard('gcloud')} />
  ) : (
    <Tile key={k} service={k} title={s.serverTitle({ name: k, target: '' })} hint={hint(k)} onClick={GUIDE[k] ? () => void invoke('open_url', { url: GUIDE[k] }).catch(() => {}) : CARD[k] && project && (() => openCard(CARD[k]!))} />
  );
  return (
    <div className="scroll mcp-page">
      {servers === undefined && <p>{t('Loading…', 'Ładowanie…', 'Cargando…')}</p>}
      {servers === null && <p className="error">{t('Could not load MCP servers.', 'Nie udało się wczytać serwerów MCP.', 'No se pudieron cargar los servidores MCP.')}</p>}
      {servers?.length === 0 && <p>{t('No MCP servers', 'Brak serwerów MCP', 'Sin servidores MCP')}</p>}
      {apps.length > 0 && <section id="project-editors">
        <h3>{t('Project applications', 'Aplikacje projektu', 'Aplicaciones del proyecto')}</h3>
        <div className="mcp-grid">{apps.map((editor) => (
          <EditorTile key={editor} editor={editor} enabled={enabledEditor(config.mcp, editor)} flip={(on) => change({ ...config, mcp: setEditor(config.mcp, editor, on) })} />
        ))}</div>
      </section>}
      {servers && group('mcp-project', start ? t('Connected', 'Podłączone', 'Conectados') : t('Project', 'Projekt', 'Proyecto'), servers.filter((m) => !m.builtin && !m.found && !apps.some((a) => a === m.name) && !waiting.includes(m)))}
      {servers?.some(m => !m.found && m.name === 'gcloud' && m.cloud_project) && (
        <button className="link" onClick={() => openCard('gcloud')}>{t('Google Cloud settings', 'Ustawienia Google Cloud', 'Ajustes de Google Cloud')}</button>
      )}
      {start && servers && (
        <div className="mcp-grid">
          {[...new Set([...START, ...missing])].filter((k) => missing.includes(k)).map((k) => (k === 'gcloud' || CARD[k] ? choice : tile)(k))}
          {waiting.map(row)}
        </div>
      )}
      {servers && group('mcp-builtin', t('Built-in tools', 'Wbudowane narzędzia', 'Herramientas integradas'), servers.filter((m) => m.builtin))}
      {!start && group('mcp-found', t('Found on this computer', 'Znalezione na tym komputerze', 'Encontrados en este equipo'), found)}
      {!start && servers && missing.length + waiting.length > 0 && (
        <section id="mcp-more">
          <h3>{t('Available to connect', 'Do podłączenia', 'Disponibles para conectar')}</h3>
          <div className="mcp-grid">
            {waiting.map(row)}
            {missing.map(tile)}
          </div>
        </section>
      )}
    </div>
  );
}

/** Kafel w stylu strony: kolor marki, ikona z logo, nazwa i kategoria pod spodem. */
function Tile({ service, browser, title, hint, children, onClick }: { service?: s.Service; browser?: boolean; title: string; hint: string; children?: ReactNode; onClick?: () => void }) {
  const click = onClick && { role: 'button', tabIndex: 0, title: service && GUIDE[service] ? t('Open the instructions', 'Otwórz instrukcję', 'Abrir las instrucciones') : t('Connect', 'Podłącz', 'Conectar'), onClick, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } } };
  return (
    <div className={onClick ? 'mcp-tile link' : 'mcp-tile'} style={{ '--brand': (service && (BRAND[service] || s.SERVICES[service].color)) || '#2a2a2e', '--art': service && ART[service] } as CSSProperties} {...click}>
      <span className="art">
        {service && !browser && <span className="watermark"><Mark service={service} white /></span>}
        <span className="icon" style={{ background: service && !browser ? ICON[service] : undefined }}>{browser ? (
          <svg className="globe" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.4" /><ellipse cx="8" cy="8" rx="2.8" ry="6.4" /><path d="M1.6 8h12.8" /></svg>
        ) : service ? <TileMark service={service} /> : <b>{title.slice(0, 1).toUpperCase()}</b>}</span>
        {children}
      </span>
      <span className="text"><b>{title}</b><small>{hint}</small></span>
    </div>
  );
}

function mcpRow({ config, change }: McpProps, tile = false) {
  const toggle = (name: string) =>
    change({ ...config, mcp: config.mcp.includes(name) ? config.mcp.filter((n) => n !== name) : [...config.mcp, name] });
  // wbudowane i z podłączonych integracji są włączone, dopóki nie ma „!nazwa”
  const byDefault = (m: s.McpServer) => m.builtin || m.auto;
  const isOn = (m: s.McpServer) => (byDefault(m) ? !config.mcp.includes(`!${m.name}`) : config.mcp.includes(m.name));
  const flip = (m: s.McpServer) =>
    byDefault(m) ? change({ ...config, mcp: [...config.mcp.filter((n) => n !== m.name && n !== `!${m.name}`), ...(isOn(m) ? [`!${m.name}`] : [])] }) : toggle(m.name);
  return (m: s.McpServer) => {
    const service = s.serviceOf(m);
    if (tile) return (
      <label key={m.name} title={`MCP: ${m.target}`}>
        <Tile service={service} browser={s.isBrowser(m)} title={s.serverTitle(m)} hint={m.found ?? (service === 'roblox' ? t('also turn it on in Studio', 'włącz go też w Studio', 'actívalo también en Studio') : service === 'blender' ? t('opens automatically', 'otwiera się automatycznie', 'se abre automáticamente') : s.categoryOf(m))}>
          <input type="checkbox" role="switch" checked={isOn(m)} onChange={() => flip(m)} />
        </Tile>
      </label>
    );
    return (
      <label className="mcp" key={m.name} title={s.isBrowser(m) ? t('On: Claude uses Claude in Chrome (your Chrome, with your sign-ins), the others use a separate Playwright browser.', 'Włączona: Claude używa Claude in Chrome (Twój Chrome, z Twoimi logowaniami), pozostali osobnej przeglądarki Playwright.', 'Activado: Claude usa Claude in Chrome (tu Chrome, con tus sesiones); los demás usan un navegador Playwright aparte.') : `MCP: ${m.target}\n\n${t('On: agents may use all of its tools, including the ones that change things.', 'Włączony: agenci mogą używać wszystkich jego narzędzi, także tych, które coś zmieniają.', 'Activado: los agentes pueden usar todas sus herramientas, incluidas las que cambian cosas.')}`}>
        <span className="service">{s.isBrowser(m) ? (
          <svg className="globe" viewBox="0 0 16 16">
            <circle cx="8" cy="8" r="6.4" />
            <ellipse cx="8" cy="8" rx="2.8" ry="6.4" />
            <path d="M1.6 8h12.8" />
          </svg>
        ) : service ? <Mark service={service} /> : m.name.slice(0, 1).toUpperCase()}</span>
        <span className="who">
          <b>{s.serverTitle(m)}</b>
          <small>{s.categoryOf(m)}</small>
        </span>
        <input type="checkbox" role="switch" checked={isOn(m)} onChange={() => flip(m)} />
      </label>
    );
  };
}

/** Krok po utworzeniu projektu: zaznaczasz usługi, a „Zacznij budować” otwiera ich karty w czacie. Wszystko można pominąć i podłączyć później w oknie MCP. */
export function StartWindow({ project, change, close, openCard, openAccount, preset, decided }: { openAccount: () => void; /** „Zacznij budować” z tymi usługami */ decided?: (picked: Card[]) => void; openCard: (kind: Card) => void; project: s.Project; change: (c: s.Config) => void; close: () => void; preset?: Card[] }) {
  useLayer(close);
  const [picked, setPicked] = useState<Card[]>(preset ?? []);
  const title = t('What will this project use?', 'Z czego będziesz korzystać?', '¿Qué va a usar este proyecto?');
  return (
    <Modal>
      <div className="window prefs roles start" role="dialog" aria-modal="true" aria-label={title}>
        <div className="page">
          <header><span>{title}</span></header>
          <McpPage start openAccount={openAccount} picked={picked} openCard={(kind) => setPicked((all) => all.includes(kind) ? all.filter((k) => k !== kind) : [...all, kind])} config={project.config} change={change} project={project} />
          <div className="buttons">
            <button type="button" onClick={close}>{t('Skip', 'Pomiń', 'Omitir')}</button>
            <button type="button" autoFocus className="primary" onClick={() => { decided?.(picked); close(); picked.forEach(openCard); }}>{t('Start building', 'Zacznij budować', 'Empezar a construir')}</button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

/** Wszystkie role z lewej, nazwa i instrukcja wybranej z prawej; „Zapisz” zapisuje wszystkie naraz. */
export function RoleWindow({ open, config, host, change, save, close, project, openCard, openAccount }: { openAccount: () => void; /** odrzucone, gdy zapis się nie udał */ save: (c: s.Config) => Promise<void>; openCard: (kind: Card) => void; open: RoleDraft | 'workflow' | 'mcp'; config: s.Config; host?: s.Host; change: (c: s.Config) => void; close: () => void; project?: s.Project }) {
  const draft = typeof open === 'string' ? undefined : open;
  const tech = useTech(config.folder);
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const fold = (key: string) => (
    <span className={folded[key] ? 'fold shut' : 'fold'} role="button" aria-label={t('Show or hide the list', 'Pokaż lub ukryj listę', 'Mostrar u ocultar la lista')} onClick={(e) => (e.stopPropagation(), setFolded((f) => ({ ...f, [key]: !f[key] })))}>▾</span>
  );
  const [page, setPage] = useState<'role' | 'workflow' | 'tech' | 'mcp'>(typeof open === 'string' ? open : 'role');
  const blank = { original: undefined, name: '', instructions: '' };
  const [roles, setRoles] = useState<RoleDraft[]>(() => [...config.roles.map((r) => ({ ...r, original: r.name })), ...(draft && !draft.original ? [blank] : [])]);
  const [at, setAt] = useState(() => (draft?.original ? config.roles.findIndex((r) => r.name === draft.original) : config.roles.length));
  const [error, setError] = useState('');
  const role = roles[at];
  const edit = (part: Partial<RoleDraft>) => setRoles(roles.map((r, i) => (i === at ? { ...r, ...part } : r)));
  const add = () => {
    setRoles([...roles, blank]);
    setAt(roles.length);
  };
  const title = (r: RoleDraft) => (r.name.trim() ? s.roleLabel(r.name) : t('New role', 'Nowa rola', 'Nuevo rol'));
  // dodana i niewypełniona rola po prostu znika
  const drafts = roles.filter((r) => r.original || r.name.trim() || r.instructions.trim());
  const [before] = useState(() => JSON.stringify(drafts));
  const ask = useRef<HTMLDialogElement>(null);
  const after = useRef(close);
  /** Każde wyjście z okna: niezapisane zmiany przepadają tylko za zgodą. */
  const leave = (then = close) => {
    if (JSON.stringify(drafts) === before) return then();
    after.current = then;
    ask.current!.showModal();
  };
  useLayer(leave);
  const [saving, setSaving] = useState(false);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (page !== 'role' || saving) return;
    const next = s.editRoles(config, drafts);
    const problem = s.checkConfig(next);
    if (problem) return setError(problem);
    setSaving(true);
    save(next).then(close, (e) => (setError(String(e)), setSaving(false)));
  };
  return (
    <Modal close={leave}>
      <form className="window prefs roles" role="dialog" aria-modal="true" aria-label={t('Roles', 'Role', 'Roles')} onSubmit={submit}>
        <nav>
          <h3>{t('Roles', 'Role', 'Roles')}</h3>
          {roles.map((r, i) => (
            <button type="button" key={i} className={page === 'role' && i === at ? 'on' : ''} onClick={() => (setPage('role'), setAt(i))}>
              <i style={{ background: s.ROLE_COLORS[i % s.ROLE_COLORS.length] }} />
              {title(r)}
            </button>
          ))}
          <button type="button" onClick={() => (setPage('role'), add())}>
            {t('+ New role', '+ Nowa rola', '+ Nuevo rol')}
          </button>
          <button type="button" className={page === 'workflow' ? 'on' : ''} onClick={() => setPage('workflow')}>
            {t('Workflow', 'Przepływ pracy', 'Flujo de trabajo')}
          </button>
          <button type="button" className={page === 'tech' ? 'on' : ''} onClick={() => setPage('tech')}>
            {t('Technologies', 'Technologie', 'Tecnologías')}
            {tech.outdated.length > 0 && <span className="outdated">{tech.outdated.length}</span>}
            {fold('tech')}
          </button>
          {!folded.tech && <Branch items={techGroups(tech.stack).map((g) => ({ id: g.id, name: g.category }))} open={() => setPage('tech')} />}
          <button type="button" className={page === 'mcp' ? 'on' : ''} onClick={() => setPage('mcp')}>
            MCP
            {fold('mcp')}
          </button>
          {!folded.mcp && <Branch items={MCP_SECTIONS()} open={() => setPage('mcp')} />}
        </nav>
        <div className="page">
          <header>
            <span>{page === 'mcp' ? 'MCP' : page === 'tech' ? t('Technologies', 'Technologie', 'Tecnologías') : page === 'workflow' ? t('Workflow', 'Przepływ pracy', 'Flujo de trabajo') : title(role)}</span>
            <button type="button" className="x" aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={() => leave()}>
              <svg viewBox="0 0 24 24">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </header>
          {page === 'mcp' ? <McpPage openAccount={openAccount} config={config} change={change} project={project} openCard={(kind) => leave(() => (close(), openCard(kind)))} /> : page === 'tech' ? <TechPage folder={config.folder} close={leave} /> : page === 'workflow' ? <Workflow config={config} host={host} /> : <div className="scroll">
            <label>
              {t('Name', 'Nazwa', 'Nombre')}
              <input autoFocus key={at} placeholder={t('Name, e.g. Tester', 'Nazwa, np. Tester', 'Nombre, p. ej. Tester')} value={role.name} onChange={(e) => edit({ name: e.target.value })} />
            </label>
            <label className="grow">
              {t('System prompt', 'Prompt systemowy', 'Instrucciones del sistema')}
              <textarea placeholder={t('What should this role do?', 'Co ta rola ma robić?', '¿Qué debe hacer este rol?')} value={role.instructions} onChange={(e) => edit({ instructions: e.target.value })} />
            </label>
            {error && <p className="error" role="alert">{error}</p>}
            <div className="buttons">
              <button type="button" onClick={() => leave()}>
                {t('Cancel', 'Anuluj', 'Cancelar')}
              </button>
              <button type="submit" className="primary">
                {t('Save', 'Zapisz', 'Guardar')}
              </button>
            </div>
          </div>}
        </div>
      </form>
      <Confirm
        box={ask}
        title={t('Discard unsaved changes?', 'Odrzucić niezapisane zmiany?', '¿Descartar los cambios sin guardar?')}
        stay={t('Keep editing', 'Kontynuuj edycję', 'Seguir editando')}
        go={t('Discard changes', 'Odrzuć zmiany', 'Descartar los cambios')}
        onGo={() => after.current()}
      >
        <p>{t('Your changes to the roles have not been saved. If you close the editor, they will be lost.', 'Zmiany wprowadzone w rolach nie zostały zapisane. Jeśli zamkniesz edycję, zostaną utracone.', 'Los cambios en los roles no se han guardado. Si cierras el editor, se perderán.')}</p>
      </Confirm>
    </Modal>
  );
}
