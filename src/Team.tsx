// Lista zespołu jak na Discordzie: role to grupy, a prawy klik na agencie zmienia rolę i model.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { Avatar, Web } from './Chat.tsx';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';
import type { Item, MenuState } from './Menu.tsx';
import { Face } from './Face.tsx';
import * as s from './state.ts';


/** `original` pusty = nowa rola */
export type RoleDraft = { original?: string; name: string; instructions: string };

export function addAgentItems(config: s.Config, accounts: s.Accounts, change: (c: s.Config) => void, role = ''): Item[] {
  return s.TOOLS.map((tool) => {
    const account = accounts[tool];
    const note = !account ? t(' (checking…)', ' (sprawdzam…)') : account.loggedIn ? '' : t(' (not signed in)', ' (niezalogowany)');
    return {
      label: s.TITLES[tool] + note,
      tool,
      disabled: !account?.loggedIn,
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
      ? [{ label: t('Ask before reviewing', 'Pytaj przed recenzją'), checked: !!project.ask, onClick: () => void window.dispatchEvent(new CustomEvent('review-mode', { detail: { folder: config.folder, ask: !project.ask } })) }]
      : [];

  const agentMenu = (agent: s.Agent) => (): Item[] => {
    const set = (part: Partial<s.Agent>) => change({ ...config, agents: config.agents.map((a) => (a === agent ? { ...a, ...part } : a)) });
    // wysiłek, którego nowy model nie zna, wraca do domyślnego
    const model = (id: string) => set({ model: id, effort: s.effortsFor(accounts, agent.tool, id).includes(agent.effort) ? agent.effort : '' });
    const account = accounts[agent.tool];
    return [
      { label: t('Send a message', 'Wyślij wiadomość'), onClick: () => select(agent.name) },
      ...askItems(agent.role),
      'sep',
      {
        label: t('Role', 'Rola'),
        children: [
          ...config.roles.map((role, i) => ({
            label: s.roleLabel(role.name),
            color: s.ROLE_COLORS[i % s.ROLE_COLORS.length],
            checked: agent.role === role.name,
            onClick: () => set({ role: agent.role === role.name ? '' : role.name }),
          })),
          'sep',
          { label: t('+ New role…', '+ Nowa rola…'), onClick: () => editRole({ name: '', instructions: '' }) },
        ],
      },
      {
        label: t('Provider', 'Dostawca'),
        children: s.TOOLS.map((tool) => {
          const other = accounts[tool];
          const note = !other ? t(' (checking…)', ' (sprawdzam…)') : other.loggedIn ? '' : t(' (not signed in)', ' (niezalogowany)');
          return {
            label: s.TITLES[tool] + note,
            tool,
            checked: agent.tool === tool,
            disabled: agent.tool !== tool && !other?.loggedIn,
            onClick: () => change(s.switchTool(config, agent, tool)),
          };
        }),
      },
      {
        label: 'Model',
        custom: model,
        children: account
          ? [{ id: '', label: t('default', 'domyślny') }, ...account.models].map((m) => ({
              label: m.label,
              checked: agent.model === m.id,
              onClick: () => model(m.id),
            }))
          : [{ label: t('loading the list…', 'wczytuję listę…'), disabled: true }],
      },
      {
        label: t('Effort', 'Wysiłek'),
        children: ['', ...s.effortsFor(accounts, agent.tool, agent.model)].map((effort) => ({
          label: effort || t('default', 'domyślny'),
          checked: agent.effort === effort,
          onClick: () => set({ effort }),
        })),
      },
      'sep',
      {
        label: t('Add a copy (e.g. with another model)', 'Dodaj kopię (np. z innym modelem)'),
        onClick: () => change({ ...config, agents: [...config.agents, { ...agent, name: s.freeName(config, s.TITLES[agent.tool]) }] }),
      },
      { label: t('Remove from the team', 'Usuń z zespołu'), color: s.RED, onClick: () => change({ ...config, agents: config.agents.filter((a) => a !== agent) }) },
    ];
  };

  const roleMenu = (role: s.Role) => (): Item[] => [
    ...askItems(role.name),
    { label: t('Add agent', 'Dodaj agenta'), children: addAgentItems(config, accounts, change, role.name) },
    { label: t('Edit role and instructions', 'Edytuj rolę i instrukcję'), onClick: () => editRole({ original: role.name, ...role }) },
    {
      label: t('Delete role', 'Usuń rolę'),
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
      title={t('Options', 'Opcje')}
      aria-label={`${t('Options', 'Opcje')}: ${name}`}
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
      ? (chat.steps.at(-1) ?? t('Thinking…', 'Myśli…'))
      : account && !account.loggedIn
        ? t('not signed in', 'niezalogowany')
        : !account
          ? '' // modele jeszcze się ładują; surowa nazwa migałaby, zanim dojdzie ładna
          : [s.modelLabel(accounts, agent) || t('default model', 'model domyślny'), agent.effort].filter(Boolean).join(' · ');
    return (
      <div key={agent.name} className="seat">
        <button
          className={project.selected === agent.name ? 'member active' : 'member'}
          onClick={() => select(agent.name)}
          onContextMenu={(e) => e.preventDefault()}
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
        {dots(agent.name, agentMenu(agent))}
      </div>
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
          <h3>{t('No role', 'Bez roli')} — {free.length}</h3>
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
  const [site, setSite] = useState<{ config: boolean; url: string | null }>({ config: false, url: null });
  useEffect(() => {
    const read = () => {
      invoke<s.McpServer[]>('mcp_servers', { folder: config.folder }).then(setServers);
      invoke<string | null>('github', { folder: config.folder }).then(setRepo);
      invoke<string | null>('vercel', { folder: config.folder }).then(setHosted);
      invoke<string | null>('vercel_site', { folder: config.folder }).then(setVercelUrl);
      invoke<string | null>('railway', { folder: config.folder }).then(setRailway);
      invoke<typeof sentry>('sentry', { folder: config.folder }).then(setSentry);
      invoke<{ config: boolean; url: string | null }>('cloudflare', { folder: config.folder }).then(setSite);
      invoke<typeof mail>('resend_status', { folder: config.folder }).then(setMail);
      invoke<typeof base>('supabase_linked', { folder: config.folder }).then(setBase);
    };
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
      window.removeEventListener('focus', read);
      window.removeEventListener('project-changed', read);
    };
  }, [config.folder]);

  // adres sprzed ustalania domeny zamieniamy na domenę produkcyjną, raz na projekt
  useEffect(() => {
    invoke<string | null>('vercel_refresh', { folder: config.folder }).then((domain) => domain && setVercelUrl(domain));
  }, [config.folder]);

  const toggle = (name: string) =>
    change({ ...config, mcp: config.mcp.includes(name) ? config.mcp.filter((n) => n !== name) : [...config.mcp, name] });
  const cloudflare = site.config && !servers.some((m) => s.serviceOf(m) === 'cloudflare');
  const resend = mail.prepared || mail.connected;
  if (!resend && !server && !repo && hosted === null && vercelUrl === null && railway === null && sentry === null && !cloudflare && !base.prepared && !base.linked && !servers.length) return null;
  const hasProject = resend || server || repo || hosted !== null || vercelUrl !== null || railway !== null || sentry !== null || cloudflare || base.prepared || base.linked;
  const project = hasProject ? (
    <section className="services">
      <h3>{t('Project', 'Projekt')}</h3>
      {server && (
        <div className="mcp repo" title={server.error ?? `npm run ${server.script}`}>
          <span className="service">
            <Face folder={config.folder} fallback={<i className={server.running ? 'dot on' : 'dot'} />} />
          </span>
          <span className="who">
            <b>{t('Site', 'Strona')}</b>
            <small>
              {server.url ? (
                t('running', 'działa')
              ) : server.installing ? (
                t('installing…', 'instaluje paczki…')
              ) : server.running ? (
                t('starting…', 'startuje…')
              ) : server.error ? (
                t('did not start (hover)', 'nie wstała (najedź)')
              ) : (
                t('off', 'wyłączona')
              )}
            </small>
          </span>
          <button
            className={server.running ? 'run stop' : 'run'}
            title={server.running ? t('Stop', 'Zatrzymaj') : t('Run', 'Uruchom')}
            aria-label={server.running ? t('Stop the site', 'Zatrzymaj stronę') : t('Run the site', 'Uruchom stronę')}
            onClick={() => toggleServer(server.running)}
          >
            <svg viewBox="0 0 16 16">
              {server.running ? <rect x="3.5" y="3.5" width="9" height="9" rx="1.5" /> : <path d="M4.5 3l9 5-9 5z" />}
            </svg>
          </button>
          {server.url && <Web url={server.url} />}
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
          <Act kind="manage" label={t('Manage', 'Zarządzaj')} onClick={() => openCard('github')} />
          <Web url={`https://github.com/${repo}`} />
        </div>
      )}
      {(hosted !== null || vercelUrl !== null) && (
        <div className="mcp repo">
          <span className="open" title={vercelUrl ?? undefined}>
            <span className="service"><Mark service="vercel" /></span>
            <span className="who">
              <b>Vercel</b>
              <small>{vercelUrl === null ? t('not deployed', 'niewdrożone') : vercelUrl ? host(vercelUrl) : t('deployed', 'wdrożone')}</small>
            </span>
          </span>
          <Act kind={vercelUrl === null ? 'deploy' : 'manage'} label={vercelUrl === null ? t('Deploy', 'Wdróż') : t('Manage', 'Zarządzaj')} onClick={() => openCard('vercel')} />
          {vercelUrl && <Web url={vercelUrl} />}
        </div>
      )}
      {railway !== null && (
        <div className="mcp repo">
          <span className="open" title={railway || undefined}>
            <span className="service"><Mark service="railway" /></span>
            <span className="who">
              <b>Railway</b>
              <small>{railway ? host(railway) : t('not deployed', 'niewdrożone')}</small>
            </span>
          </span>
          <Act kind={railway ? 'manage' : 'deploy'} label={railway ? t('Manage', 'Zarządzaj') : t('Deploy', 'Wdróż')} onClick={() => openCard('railway')} />
          {railway && <Web url={railway} />}
        </div>
      )}
      {sentry !== null && (
        <div className="mcp repo">
          <span className="open" title={t('Reads unresolved errors from Sentry. The token stays on this computer.', 'Czyta nierozwiązane błędy z Sentry. Token zostaje na tym komputerze.')}>
            <span className="service"><Mark service="sentry" /></span>
            <span className="who">
              <b>Sentry</b>
              <small>{sentry.project ?? t('errors', 'błędy')}</small>
            </span>
          </span>
          <Act kind="pulse" label={t('Check errors', 'Sprawdź błędy')} onClick={() => openCard('sentry')} />
          {sentry.org && <Web url={`https://sentry.io/organizations/${sentry.org}/issues/`} />}
        </div>
      )}
      {cloudflare && (
        <div className="mcp repo">
          <span className="open" title={site.url ?? undefined}>
            <span className="service"><Mark service="cloudflare" /></span>
            <span className="who">
              <b>Cloudflare</b>
              <small>{site.url === null ? t('not deployed', 'niewdrożone') : site.url ? host(site.url) : t('deployed', 'wdrożone')}</small>
            </span>
          </span>
          <Act kind={site.url === null ? 'deploy' : 'manage'} label={site.url === null ? t('Deploy', 'Wdróż') : t('Manage', 'Zarządzaj')} onClick={() => openCard('cloud')} />
          {site.url && <Web url={site.url} />}
        </div>
      )}
      {(base.prepared || base.linked) && (
        <div className="mcp repo">
          <span className="open">
            <span className="service"><Mark service="supabase" /></span>
            <span className="who">
              <b>Supabase</b>
              <small>{base.linked?.name ?? t('not connected', 'niepołączone')}</small>
            </span>
          </span>
          <Act kind={base.linked ? 'manage' : 'connect'} label={base.linked ? t('Manage', 'Zarządzaj') : t('Connect', 'Połącz')} onClick={() => openCard('supabase')} />
          {base.linked && <Web url={`https://supabase.com/dashboard/project/${base.linked.id}`} />}
        </div>
      )}
      {resend && (
        <div className="mcp repo">
          <span className="open">
            <span className="service"><Mark service="resend" /></span>
            <span className="who">
              <b>Resend</b>
              <small>{mail.connected ? t('e-mail', 'e-maile') : t('not connected', 'niepołączone')}</small>
            </span>
          </span>
          <Act kind={mail.connected ? 'manage' : 'connect'} label={mail.connected ? t('Manage', 'Zarządzaj') : t('Connect', 'Połącz')} onClick={() => openCard('resend')} />
        </div>
      )}
    </section>
  ) : null;
  const mcp = servers.length > 0 ? (
    <section className="services">
      <h3>MCP</h3>
      {servers.map((m) => {
        const service = s.serviceOf(m);
        return (
          <label className="mcp" key={m.name} title={s.isBrowser(m) ? t('On: Claude uses Claude in Chrome (your Chrome, with your sign-ins), the others use a separate Playwright browser.', 'Włączona: Claude używa Claude in Chrome (Twój Chrome, z Twoimi logowaniami), pozostali osobnej przeglądarki Playwright.') : `MCP: ${m.target}\n\n${t('On: agents may use all of its tools, including the ones that change things.', 'Włączony: agenci mogą używać wszystkich jego narzędzi, także tych, które coś zmieniają.')}`}>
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
            <input type="checkbox" role="switch" checked={config.mcp.includes(m.name)} onChange={() => toggle(m.name)} />
          </label>
        );
      })}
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
      <h3>{t('Skills', 'Skille')}</h3>
      {group(t('In the project', 'W projekcie'), skills.filter((x) => x.project))}
      {group(t('Global', 'Globalne'), skills.filter((x) => !x.project))}
    </section>
  );
}

export function RoleWindow({ draft, config, change, close }: { draft: RoleDraft; config: s.Config; change: (c: s.Config) => void; close: () => void }) {
  const [name, setName] = useState(draft.name);
  const [instructions, setInstructions] = useState(draft.instructions);
  const [error, setError] = useState('');
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const role = { name: name.trim(), instructions };
    const { original } = draft;
    const next = original
      ? {
          ...config,
          // zmiana nazwy roli przenosi jej agentów
          roles: config.roles.map((r) => (r.name === original ? role : r)),
          agents: config.agents.map((a) => (a.role === original ? { ...a, role: role.name } : a)),
        }
      : { ...config, roles: [...config.roles, role] };
    const problem = s.checkConfig(next);
    if (problem) return setError(problem);
    change(next);
    close();
  };
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <form className="window" onSubmit={save} onKeyDown={(e) => e.key === 'Escape' && close()}>
        <h2>{draft.original ? t('Edit role', 'Edytuj rolę') : t('New role', 'Nowa rola')}</h2>
        <input autoFocus placeholder={t('Name, e.g. Tester', 'Nazwa, np. Tester')} value={name} onChange={(e) => setName(e.target.value)} />
        <textarea placeholder={t('What should this role do?', 'Co ta rola ma robić?')} rows={5} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
        {error && <p className="error">{error}</p>}
        <div className="buttons">
          <button type="button" onClick={close}>
            {t('Cancel', 'Anuluj')}
          </button>
          <button type="submit" className="primary">
            {t('Save', 'Zapisz')}
          </button>
        </div>
      </form>
    </div>
  );
}
