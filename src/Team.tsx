// Lista zespołu jak na Discordzie: role to grupy, a prawy klik na agencie zmienia rolę i model.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { Avatar, Web } from './Chat.tsx';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';
import type { Item, MenuState } from './Menu.tsx';
import { Face } from './Face.tsx';
import * as s from './state.ts';
import { Workflow } from './Workflow.tsx';
import { web } from './web.ts';
import context7 from './logos/context7.svg';


/** `original` pusty = nowa rola */
export type RoleDraft = { original?: string; name: string; instructions: string };

// lokalne serwery się nie logują; wybrać można zawsze, a gdy serwer nie działa, powie o tym błąd przy starcie
const local = (tool: s.Tool) => tool === 'ollama' || tool === 'llamacpp';

/** Dopisek przy dostawcy, do którego trzeba się zalogować. */
const unavailable = (tool: s.Tool) =>
  local(tool) ? '' : t(' (not signed in)', ' (niezalogowany)', ' (sin sesión)');

export function addAgentItems(config: s.Config, accounts: s.Accounts, change: (c: s.Config) => void, role = ''): Item[] {
  return s.TOOLS.map((tool) => {
    const account = accounts[tool];
    const note = !account ? t(' (checking…)', ' (sprawdzam…)', ' (comprobando…)') : account.loggedIn ? '' : unavailable(tool);
    return {
      label: s.TITLES[tool] + note,
      tool,
      disabled: !local(tool) && !account?.loggedIn,
      onClick: () =>
        change({ ...config, agents: [...config.agents, { name: s.freeName(config, s.TITLES[tool]), tool, model: '', effort: '', role }] }),
    };
  });
}

type Props = {
  project: s.Project;
  accounts: s.Accounts;
  change: (c: s.Config) => void;
  select: (name: string) => void;
  openMenu: (e: React.MouseEvent, items: MenuState['items']) => void;
  editRole: (draft: RoleDraft) => void;
  server?: s.Server;
  openCard: (kind: 'cloud' | 'github' | 'supabase' | 'vercel' | 'railway' | 'sentry' | 'resend') => void;
  toggleServer: (running: boolean) => void;
};

export function Team({ project, accounts, change, select, openMenu, editRole, server, toggleServer, openCard }: Props) {
  const { config } = project;

  // wyłącza je checkbox na karcie recenzji, a tu można włączyć z powrotem
  const askItems = (role: string): Item[] =>
    s.isRole(role, 'reviewer')
      ? [{ label: t('Ask before reviewing', 'Pytaj przed recenzją', 'Preguntar antes de revisar'), checked: !!project.ask, onClick: () => void window.dispatchEvent(new CustomEvent('review-mode', { detail: { folder: config.folder, ask: !project.ask } })) }]
      : [];

  const agentMenu = (agent: s.Agent) => (): Item[] => {
    const set = (part: Partial<s.Agent>) => change({ ...config, agents: config.agents.map((a) => (a === agent ? { ...a, ...part } : a)) });
    // wysiłek, którego nowy model nie zna, wraca do domyślnego
    const model = (id: string) => {
      const efforts = s.effortsFor(accounts, agent.tool, id);
      set({ model: id, effort: efforts.includes(agent.effort) ? agent.effort : agent.tool === 'agy' && efforts.length ? s.defaultEffort(efforts) : '' });
    };
    const account = accounts[agent.tool];
    return [
      { label: t('Send a message', 'Wyślij wiadomość', 'Enviar un mensaje'), onClick: () => select(agent.name) },
      ...askItems(agent.role),
      'sep',
      {
        label: t('Role', 'Rola', 'Rol'),
        children: [
          ...config.roles.map((role, i) => ({
            label: s.roleLabel(role.name),
            color: s.ROLE_COLORS[i % s.ROLE_COLORS.length],
            checked: agent.role === role.name,
            onClick: () => set({ role: agent.role === role.name ? '' : role.name }),
          })),
          'sep',
          { label: t('+ New role…', '+ Nowa rola…', '+ Nuevo rol…'), onClick: () => editRole({ name: '', instructions: '' }) },
        ],
      },
      {
        label: t('Provider', 'Dostawca', 'Proveedor'),
        children: s.TOOLS.map((tool) => {
          const other = accounts[tool];
          const note = !other ? t(' (checking…)', ' (sprawdzam…)', ' (comprobando…)') : other.loggedIn ? '' : unavailable(tool);
          return {
            label: s.TITLES[tool] + note,
            tool,
            checked: agent.tool === tool,
            disabled: agent.tool !== tool && !local(tool) && !other?.loggedIn,
            onClick: () => change(s.switchTool(config, agent, tool)),
          };
        }),
      },
      {
        label: 'Model',
        custom: model,
        children: account
          ? [{ id: '', label: t('default', 'domyślny', 'predeterminado') }, ...account.models].map((m) => ({
              label: m.label,
              checked: agent.model === m.id,
              onClick: () => model(m.id),
            }))
          : [{ label: t('loading the list…', 'wczytuję listę…', 'cargando la lista…'), disabled: true }],
      },
      {
        label: t('Effort', 'Wysiłek', 'Esfuerzo'),
        // w Antigravity model z poziomami zawsze ma któryś wybrany
        children: [...(agent.tool === 'agy' && s.effortsFor(accounts, agent.tool, agent.model).length ? [] : ['']), ...s.effortsFor(accounts, agent.tool, agent.model)].map((effort) => ({
          label: effort || t('default', 'domyślny', 'predeterminado'),
          checked: agent.effort === effort,
          onClick: () => set({ effort }),
        })),
      },
      'sep',
      {
        label: t('Add a copy (e.g. with another model)', 'Dodaj kopię (np. z innym modelem)', 'Añadir una copia (p. ej. con otro modelo)'),
        onClick: () => change({ ...config, agents: [...config.agents, { ...agent, name: s.freeName(config, s.TITLES[agent.tool]) }] }),
      },
      { label: t('Remove from the team', 'Usuń z zespołu', 'Quitar del equipo'), color: s.RED, onClick: () => change({ ...config, agents: config.agents.filter((a) => a !== agent) }) },
    ];
  };

  const roleMenu = (role: s.Role) => (): Item[] => [
    ...askItems(role.name),
    { label: t('Add agent', 'Dodaj agenta', 'Añadir agente'), children: addAgentItems(config, accounts, change, role.name) },
    { label: t('Edit role and instructions', 'Edytuj rolę i instrukcję', 'Editar rol e instrucciones'), onClick: () => editRole({ original: role.name, ...role }) },
    {
      label: t('Delete role', 'Usuń rolę', 'Eliminar rol'),
      color: s.RED,
      onClick: () =>
        change({
          ...config,
          roles: config.roles.filter((r) => r !== role),
          agents: config.agents.map((a) => (a.role === role.name ? { ...a, role: '' } : a)),
        }),
    },
  ];

  /** Trzy kropki: menu otwiera się lewym kliknięciem, pod nimi, żeby niczego nie zasłaniało. */
  const dots = (name: string, items: () => Item[]) => (
    <button
      className="dots-menu"
      title={t('Options', 'Opcje', 'Opciones')}
      aria-label={`${t('Options', 'Opcje', 'Opciones')}: ${name}`}
      onClick={(e) => {
        const { right, bottom } = e.currentTarget.getBoundingClientRect();
        openMenu({ preventDefault: () => {}, clientX: right, clientY: bottom + 4 } as React.MouseEvent, items);
      }}
    >
      <svg viewBox="0 0 24 24">
        <circle cx="5" cy="12" r="1.8" />
        <circle cx="12" cy="12" r="1.8" />
        <circle cx="19" cy="12" r="1.8" />
      </svg>
    </button>
  );

  const member = (agent: s.Agent) => {
    const account = accounts[agent.tool];
    const chat = project.chats[agent.name];
    const working = chat?.run !== undefined;
    const color = s.agentColor(config, agent.name);
    const about = working
      ? (chat.steps.at(-1) ?? t('Thinking…', 'Myśli…', 'Pensando…'))
      : account && !account.loggedIn
        ? unavailable(agent.tool).replace(/^ \(|\)$/g, '')
        : !account
          ? '' // modele jeszcze się ładują; surowa nazwa migałaby, zanim dojdzie ładna
          : [s.modelLabel(accounts, agent) || t('default model', 'model domyślny', 'modelo predeterminado'), agent.effort].filter(Boolean).join(' · ');
    return (
      <button
        key={agent.name}
        className={project.selected === agent.name ? 'member active' : 'member'}
        // na telefonie nie ma prawego przycisku: drugie dotknięcie wybranego otwiera jego menu
        onClick={(e) => (web && project.selected === agent.name ? openMenu(e, agentMenu(agent)) : select(agent.name))}
        onContextMenu={(e) => openMenu(e, agentMenu(agent))}
      >
        <span className="badge">
          <Avatar name={agent.name} color={color} tool={agent.tool} size={32} />
          <i className={working ? 'dot busy' : account?.loggedIn ? 'dot on' : 'dot'} />
        </span>
        <span className="who">
          <b style={{ color }}>{agent.name}</b>
          <small>{about}</small>
        </span>
      </button>
    );
  };

  const free = config.agents.filter((a) => !config.roles.some((r) => r.name === a.role));
  return (
    <aside className="team">
      {config.roles.map((role) => {
        const members = config.agents.filter((a) => a.role === role.name);
        return (
          <section key={role.name}>
            <h3 onContextMenu={(e) => e.preventDefault()}>
              {s.roleLabel(role.name)} — {members.length}
              {dots(s.roleLabel(role.name), roleMenu(role))}
            </h3>
            {members.map(member)}
          </section>
        );
      })}
      {free.length > 0 && (
        <section>
          <h3>{t('No role', 'Bez roli', 'Sin rol')} — {free.length}</h3>
          {free.map(member)}
        </section>
      )}
      <Mcp config={config} change={change} server={server} toggleServer={toggleServer} openCard={openCard} />
      <Skills folder={config.folder} />
    </aside>
  );
}

/** Sama domena do podpisu wiersza: bez https i ukośnika na końcu. */
const host = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '');

const ICONS = {
  manage: <path d="M2 4.5h7M12 4.5h2M2 11.5h2M7 11.5h7M10.5 3a1.5 1.5 0 100 3 1.5 1.5 0 000-3zM5.5 10a1.5 1.5 0 100 3 1.5 1.5 0 000-3z" />,
  // puls: sprawdzenie, czy są błędy
  pulse: <path d="M1.5 8h3l2-5 3 10 2-5h3" />,
  // rakieta: wdrożenie
  deploy: <path d="M8 1.8c2.2 1.2 3.4 3.4 3.4 6V11H4.6V7.8c0-2.6 1.2-4.8 3.4-6zM4.6 9.5l-1.8 2 1.8.3M11.4 9.5l1.8 2-1.8.3M8 12.8v1.6M8 5.3a1 1 0 100 2 1 1 0 000-2z" />,
  // strzałka do drzwi: logowanie i łączenie z kontem
  connect: <path d="M6.5 3H3.5v10h3M7 8h6.5M10.5 5l3 3-3 3" />,
};

/** Akcja wiersza usługi jako ikona; opis w podpowiedzi i dla czytników ekranu. */
function Act({ kind, label, onClick }: { kind: keyof typeof ICONS; label: string; onClick: () => void }) {
  return (
    <button className="act" title={label} aria-label={label} onClick={onClick}>
      <svg viewBox="0 0 16 16">{ICONS[kind]}</svg>
    </button>
  );
}

/** Hub MCP: serwery z plików projektu, wspólne dla całego zespołu. Domyślnie wyłączone. */
function Mcp({ config, change, server, toggleServer, openCard }: { config: s.Config; change: (c: s.Config) => void } & Pick<Props, 'server' | 'toggleServer' | 'openCard'>) {
  const [servers, setServers] = useState<s.McpServer[]>([]);
  const [repo, setRepo] = useState<string | null>(null);
  const [hosted, setHosted] = useState<string | null>(null);
  const [vercelUrl, setVercelUrl] = useState<string | null>(null);
  const [railway, setRailway] = useState<string | null>(null);
  const [sentry, setSentry] = useState<{ org: string | null; project: string | null } | null>(null);
  const [base, setBase] = useState<{ prepared: boolean; linked: { id: string; name: string } | null }>({ prepared: false, linked: null });
  const [mail, setMail] = useState({ prepared: false, connected: false });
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
        get<string | null>('railway', null),
        get<{ org: string | null; project: string | null } | null>('sentry', null),
        get<{ config: boolean; url: string | null; turnstile?: boolean }>('cloudflare', { config: false, url: null }),
        get('resend_status', { prepared: false, connected: false }),
        get<{ prepared: boolean; linked: { id: string; name: string } | null }>('supabase_linked', { prepared: false, linked: null }),
      ]).then(([servers, repo, hosted, vercelUrl, railway, sentry, site, mail, base]) => {
        if (stale) return;
        setServers(servers);
        setRepo(repo);
        setHosted(hosted);
        setVercelUrl(vercelUrl);
        setRailway(railway);
        setSentry(sentry);
        setSite(site);
        setMail(mail);
        setBase(base);
      });
    setServers([]);
    setRepo(null);
    setHosted(null);
    setVercelUrl(null);
    setRailway(null);
    setSentry(null);
    setSite({ config: false, url: null });
    setBase({ prepared: false, linked: null });
    setMail({ prepared: false, connected: false });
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

  const toggle = (name: string) =>
    change({ ...config, mcp: config.mcp.includes(name) ? config.mcp.filter((n) => n !== name) : [...config.mcp, name] });
  const [more, setMore] = useState(false);
  const builtin = servers.filter((m) => m.builtin);
  // wbudowane i z podłączonych integracji są włączone, dopóki nie ma „!nazwa”
  const byDefault = (m: s.McpServer) => m.builtin || m.auto;
  const isOn = (m: s.McpServer) => (byDefault(m) ? !config.mcp.includes(`!${m.name}`) : config.mcp.includes(m.name));
  const flip = (m: s.McpServer) =>
    byDefault(m) ? change({ ...config, mcp: [...config.mcp.filter((n) => n !== m.name && n !== `!${m.name}`), ...(isOn(m) ? [`!${m.name}`] : [])] }) : toggle(m.name);
  const cloudflare = site.config || !!site.turnstile;
  const resend = mail.prepared || mail.connected;
  if (!resend && !server && !repo && hosted === null && vercelUrl === null && railway === null && sentry === null && !cloudflare && !base.prepared && !base.linked && !servers.length) return null;
  const hasProject = resend || server || repo || hosted !== null || vercelUrl !== null || railway !== null || sentry !== null || cloudflare || base.prepared || base.linked;
  const project = hasProject ? (
    <section className="services">
      <h3>{t('Project', 'Projekt', 'Proyecto')}</h3>
      {server && (
        <div className="mcp repo" title={server.error ?? `npm run ${server.script}`}>
          <span className="service">
            <Face folder={config.folder} fallback={<i className={server.running ? 'dot on' : 'dot'} />} />
          </span>
          <span className="who">
            <b>{t('Site', 'Strona', 'Sitio')}</b>
            <small>
              {server.url ? (
                t('running', 'działa', 'en marcha')
              ) : server.installing ? (
                t('installing…', 'instaluje paczki…', 'instalando…')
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
            aria-label={server.running ? t('Stop the site', 'Zatrzymaj stronę', 'Parar el sitio') : t('Run the site', 'Uruchom stronę', 'Arrancar el sitio')}
            onClick={() => toggleServer(server.running)}
          >
            <svg viewBox="0 0 16 16">
              {server.running ? <rect x="3.5" y="3.5" width="9" height="9" rx="1.5" /> : <path d="M4.5 3l9 5-9 5z" />}
            </svg>
          </button>
        </div>
      )}
      {/* jak przy Cloudflare: wiersz dopiero, gdy projekt coś z GitHubem ma; wcześniej wystarczy napisać na czacie */}
      {repo && (
        <div className="mcp repo">
          <span className="open" title={`github.com/${repo}`}>
            <span className="service"><Mark service="github" /></span>
            <span className="who">
              <b>GitHub</b>
              <small>{repo.split('/')[1]}</small>
            </span>
          </span>
          <Web url={`https://github.com/${repo}`} />
          <Act kind="manage" label={t('Manage', 'Zarządzaj', 'Gestionar')} onClick={() => openCard('github')} />
        </div>
      )}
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
          <Act kind={vercelUrl === null ? 'deploy' : 'manage'} label={vercelUrl === null ? t('Deploy', 'Wdróż', 'Desplegar') : t('Manage', 'Zarządzaj', 'Gestionar')} onClick={() => openCard('vercel')} />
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
          <Act kind={railway ? 'manage' : 'deploy'} label={railway ? t('Manage', 'Zarządzaj', 'Gestionar') : t('Deploy', 'Wdróż', 'Desplegar')} onClick={() => openCard('railway')} />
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
          <Act kind="pulse" label={t('Check errors', 'Sprawdź błędy', 'Ver errores')} onClick={() => openCard('sentry')} />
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
          {/* sama integracja: nie ma czego wdrażać, więc zostaje link do panelu */}
          {!site.config && <Web url="https://dash.cloudflare.com/?to=/:account/turnstile" />}
          {site.url && <Web url={site.url} />}
          {site.config && <Act kind={site.url === null ? 'deploy' : 'manage'} label={site.url === null ? t('Deploy', 'Wdróż', 'Desplegar') : t('Manage', 'Zarządzaj', 'Gestionar')} onClick={() => openCard('cloud')} />}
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
          <Act kind={base.linked ? 'manage' : 'connect'} label={base.linked ? t('Manage', 'Zarządzaj', 'Gestionar') : t('Connect', 'Połącz', 'Conectar')} onClick={() => openCard('supabase')} />
        </div>
      )}
      {resend && (
        <div className="mcp repo">
          <span className="open">
            <span className="service"><Mark service="resend" /></span>
            <span className="who">
              <b>Resend</b>
              <small>{mail.connected ? t('e-mail', 'e-maile', 'correo') : t('not connected', 'niepołączone', 'sin conectar')}</small>
            </span>
          </span>
          <Act kind={mail.connected ? 'manage' : 'connect'} label={mail.connected ? t('Manage', 'Zarządzaj', 'Gestionar') : t('Connect', 'Połącz', 'Conectar')} onClick={() => openCard('resend')} />
        </div>
      )}
    </section>
  ) : null;
  const row = (m: s.McpServer) => {
    const service = s.serviceOf(m);
    return (
      <label className="mcp" key={m.name} title={s.isBrowser(m) ? t('On: Claude uses Claude in Chrome (your Chrome, with your sign-ins), the others use a separate Playwright browser.', 'Włączona: Claude używa Claude in Chrome (Twój Chrome, z Twoimi logowaniami), pozostali osobnej przeglądarki Playwright.', 'Activado: Claude usa Claude in Chrome (tu Chrome, con tus sesiones); los demás usan un navegador Playwright aparte.') : `MCP: ${m.target}\n\n${t('On: agents may use all of its tools, including the ones that change things.', 'Włączony: agenci mogą używać wszystkich jego narzędzi, także tych, które coś zmieniają.', 'Activado: los agentes pueden usar todas sus herramientas, incluidas las que cambian cosas.')}`}>
        <span className="service">{s.isBrowser(m) ? (
          <svg className="globe" viewBox="0 0 16 16">
            <circle cx="8" cy="8" r="6.4" />
            <ellipse cx="8" cy="8" rx="2.8" ry="6.4" />
            <path d="M1.6 8h12.8" />
          </svg>
        ) : m.name === 'context7' && m.builtin ? <img src={context7} alt="" /> : service ? <Mark service={service} /> : m.name.slice(0, 1).toUpperCase()}</span>
        <span className="who">
          <b>{s.serverTitle(m)}</b>
          <small>{s.categoryOf(m)}</small>
        </span>
        <input type="checkbox" role="switch" checked={isOn(m)} onChange={() => flip(m)} />
      </label>
    );
  };
  const mcp = servers.length > 0 ? (
    <section className="services">
      <h3>
        MCP
        {builtin.length > 0 && (
          <button className="dots-menu" title={t('Built-in tools', 'Wbudowane narzędzia', 'Herramientas integradas')} aria-label={t('Built-in tools', 'Wbudowane narzędzia', 'Herramientas integradas')} onClick={() => setMore(true)}>
            <svg viewBox="0 0 24 24">
              <circle cx="5" cy="12" r="2" />
              <circle cx="12" cy="12" r="2" />
              <circle cx="19" cy="12" r="2" />
            </svg>
          </button>
        )}
      </h3>
      {servers.filter((m) => !m.builtin).map(row)}
      {more && (
        <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && setMore(false)}>
          <div className="window" role="dialog" aria-label={t('Built-in tools', 'Wbudowane narzędzia', 'Herramientas integradas')} onKeyDown={(e) => e.key === 'Escape' && setMore(false)}>
            <h2>{t('Built-in tools', 'Wbudowane narzędzia', 'Herramientas integradas')}</h2>
            {builtin.map(row)}
            <div className="buttons">
              <button autoFocus className="primary" onClick={() => setMore(false)}>
                {t('Done', 'Gotowe', 'Hecho')}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  ) : null;
  return (
    <>
      {project}
      {mcp}
    </>
  );
}

/** Skille z folderów narzędzi; zwinięte, bo globalnych bywa dużo. */
function Skills({ folder }: { folder: string }) {
  const [skills, setSkills] = useState<s.Skill[]>([]);
  useEffect(() => {
    const read = () => invoke<s.Skill[]>('project_skills', { folder }).then(setSkills);
    setSkills([]);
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
    <section className="services">
      <h3>{t('Skills', 'Skille', 'Skills')}</h3>
      {group(t('In the project', 'W projekcie', 'En el proyecto'), skills.filter((x) => x.project))}
      {group(t('Global', 'Globalne', 'Globales'), skills.filter((x) => !x.project))}
    </section>
  );
}

/** Wszystkie role z lewej, nazwa i instrukcja wybranej z prawej; „Zapisz” zapisuje wszystkie naraz. */
export function RoleWindow({ draft, config, host, change, close }: { draft: RoleDraft; config: s.Config; host?: s.Host; change: (c: s.Config) => void; close: () => void }) {
  const [flow, setFlow] = useState(false);
  const blank = { original: undefined, name: '', instructions: '' };
  const [roles, setRoles] = useState<RoleDraft[]>(() => [...config.roles.map((r) => ({ ...r, original: r.name })), ...(draft.original ? [] : [blank])]);
  const [at, setAt] = useState(() => (draft.original ? config.roles.findIndex((r) => r.name === draft.original) : config.roles.length));
  const [error, setError] = useState('');
  const role = roles[at];
  const edit = (part: Partial<RoleDraft>) => setRoles(roles.map((r, i) => (i === at ? { ...r, ...part } : r)));
  const add = () => {
    setRoles([...roles, blank]);
    setAt(roles.length);
  };
  const title = (r: RoleDraft) => (r.name.trim() ? s.roleLabel(r.name) : t('New role', 'Nowa rola', 'Nuevo rol'));
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    // dodana i niewypełniona rola po prostu znika
    const next = s.editRoles(config, roles.filter((r) => r.original || r.name.trim() || r.instructions.trim()));
    const problem = s.checkConfig(next);
    if (problem) return setError(problem);
    change(next);
    close();
  };
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <form className="window prefs roles" role="dialog" aria-label={t('Roles', 'Role', 'Roles')} onSubmit={save} onKeyDown={(e) => e.key === 'Escape' && close()}>
        <nav>
          <button type="button" className={flow ? 'on' : ''} onClick={() => setFlow(true)}>
            {t('Workflow', 'Przepływ pracy', 'Flujo de trabajo')}
          </button>
          <h3>{t('Roles', 'Role', 'Roles')}</h3>
          {roles.map((r, i) => (
            <button type="button" key={i} className={!flow && i === at ? 'on' : ''} onClick={() => (setFlow(false), setAt(i))}>
              <i style={{ background: s.ROLE_COLORS[i % s.ROLE_COLORS.length] }} />
              {title(r)}
            </button>
          ))}
          <button type="button" onClick={() => (setFlow(false), add())}>
            {t('+ New role', '+ Nowa rola', '+ Nuevo rol')}
          </button>
        </nav>
        <div className="page">
          <header>
            <span>{flow ? t('Workflow', 'Przepływ pracy', 'Flujo de trabajo') : title(role)}</span>
            <button type="button" className="x" aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              <svg viewBox="0 0 24 24">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </header>
          {flow ? <Workflow config={config} host={host} /> : <div className="scroll">
            <label>
              {t('Name', 'Nazwa', 'Nombre')}
              <input autoFocus key={at} placeholder={t('Name, e.g. Tester', 'Nazwa, np. Tester', 'Nombre, p. ej. Tester')} value={role.name} onChange={(e) => edit({ name: e.target.value })} />
            </label>
            <label className="grow">
              {t('System prompt', 'Prompt systemowy', 'Instrucciones del sistema')}
              <textarea placeholder={t('What should this role do?', 'Co ta rola ma robić?', '¿Qué debe hacer este rol?')} value={role.instructions} onChange={(e) => edit({ instructions: e.target.value })} />
            </label>
            {error && <p className="error">{error}</p>}
            <div className="buttons">
              <button type="button" onClick={close}>
                {t('Cancel', 'Anuluj', 'Cancelar')}
              </button>
              <button type="submit" className="primary">
                {t('Save', 'Zapisz', 'Guardar')}
              </button>
            </div>
          </div>}
        </div>
      </form>
    </div>
  );
}
