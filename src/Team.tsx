// Lista zespołu jak na Discordzie: role to grupy, a prawy klik na agencie zmienia rolę i model.
import { useState } from 'react';
import { Avatar } from './Chat.tsx';
import type { Item, MenuState } from './Menu.tsx';
import * as s from './state.ts';

/** `original` pusty = nowa rola */
export type RoleDraft = { original?: string; name: string; instructions: string };

export function addAgentItems(config: s.Config, accounts: s.Accounts, change: (c: s.Config) => void): Item[] {
  return s.TOOLS.map((tool) => {
    const account = accounts[tool];
    const note = !account ? ' (sprawdzam…)' : account.loggedIn ? '' : ' (niezalogowany)';
    return {
      label: s.TITLES[tool] + note,
      disabled: !account?.loggedIn,
      onClick: () =>
        change({ ...config, agents: [...config.agents, { name: s.freeName(config, s.TITLES[tool]), tool, model: '', effort: '', role: '' }] }),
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
};

export function Team({ project, accounts, change, select, openMenu, editRole }: Props) {
  const { config } = project;

  const agentMenu = (agent: s.Agent) => (): Item[] => {
    const set = (part: Partial<s.Agent>) => change({ ...config, agents: config.agents.map((a) => (a === agent ? { ...a, ...part } : a)) });
    // wysiłek, którego nowy model nie zna, wraca do domyślnego
    const model = (id: string) => set({ model: id, effort: s.effortsFor(accounts, agent.tool, id).includes(agent.effort) ? agent.effort : '' });
    const account = accounts[agent.tool];
    return [
      { label: 'Wyślij wiadomość', onClick: () => select(agent.name) },
      'sep',
      {
        label: 'Rola',
        children: [
          ...config.roles.map((role, i) => ({
            label: role.name,
            color: s.ROLE_COLORS[i % s.ROLE_COLORS.length],
            checked: agent.role === role.name,
            onClick: () => set({ role: agent.role === role.name ? '' : role.name }),
          })),
          'sep',
          { label: '+ Nowa rola…', onClick: () => editRole({ name: '', instructions: '' }) },
        ],
      },
      {
        label: 'Model',
        custom: model,
        children: account
          ? [{ id: '', label: 'domyślny' }, ...account.models].map((m) => ({
              label: m.label,
              checked: agent.model === m.id,
              onClick: () => model(m.id),
            }))
          : [{ label: 'wczytuję listę…', disabled: true }],
      },
      {
        label: 'Wysiłek',
        children: ['', ...s.effortsFor(accounts, agent.tool, agent.model)].map((effort) => ({
          label: effort || 'domyślny',
          checked: agent.effort === effort,
          onClick: () => set({ effort }),
        })),
      },
      'sep',
      {
        label: 'Dodaj kopię (np. z innym modelem)',
        onClick: () => change({ ...config, agents: [...config.agents, { ...agent, name: s.freeName(config, s.TITLES[agent.tool]) }] }),
      },
      { label: 'Usuń z zespołu', color: s.RED, onClick: () => change({ ...config, agents: config.agents.filter((a) => a !== agent) }) },
    ];
  };

  const roleMenu = (role: s.Role) => (): Item[] => [
    { label: 'Edytuj rolę i instrukcję', onClick: () => editRole({ original: role.name, ...role }) },
    {
      label: 'Usuń rolę',
      color: s.RED,
      onClick: () =>
        change({
          ...config,
          roles: config.roles.filter((r) => r !== role),
          agents: config.agents.map((a) => (a.role === role.name ? { ...a, role: '' } : a)),
        }),
    },
  ];

  const member = (agent: s.Agent) => {
    const account = accounts[agent.tool];
    const chat = project.chats[agent.name];
    const working = chat?.run !== undefined;
    const color = s.agentColor(config, agent.name);
    const about = working
      ? (chat.steps.at(-1) ?? 'Myśli…')
      : account && !account.loggedIn
        ? 'niezalogowany'
        : [s.modelLabel(accounts, agent) || 'model domyślny', agent.effort].filter(Boolean).join(' · ');
    return (
      <button
        key={agent.name}
        className={project.selected === agent.name ? 'member active' : 'member'}
        onClick={() => select(agent.name)}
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
      {config.roles.map((role, i) => {
        const members = config.agents.filter((a) => a.role === role.name);
        return (
          <section key={role.name}>
            <h3 style={{ color: s.ROLE_COLORS[i % s.ROLE_COLORS.length] }} onContextMenu={(e) => openMenu(e, roleMenu(role))}>
              {role.name} — {members.length}
            </h3>
            {members.map(member)}
          </section>
        );
      })}
      {free.length > 0 && (
        <section>
          <h3>Bez roli — {free.length}</h3>
          {free.map(member)}
        </section>
      )}
      <p className="hint">
        Prawy klik na agencie: rola i model.
        <br />
        Prawy klik na projekcie po lewej: nowy agent lub rola.
      </p>
    </aside>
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
        <h2>{draft.original ? 'Edytuj rolę' : 'Nowa rola'}</h2>
        <input autoFocus placeholder="Nazwa, np. Tester" value={name} onChange={(e) => setName(e.target.value)} />
        <textarea placeholder="Co ta rola ma robić?" rows={5} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
        {error && <p className="error">{error}</p>}
        <div className="buttons">
          <button type="button" onClick={close}>
            Anuluj
          </button>
          <button type="submit" className="primary">
            Zapisz
          </button>
        </div>
      </form>
    </div>
  );
}
