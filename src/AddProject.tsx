// Okno po kliknięciu „+”: nowy pusty projekt albo folder, który już jest na dysku.
import { invoke } from '@tauri-apps/api/core';
import { useCallback, useEffect, useState } from 'react';
import { t } from './i18n.ts';
import { useLayer } from './layers.ts';
import * as s from './state.ts';
import { Avatar } from './Chat.tsx';
import { Menu, type Item, type MenuState } from './Menu.tsx';
import { effortItems, modelItems, toolItems } from './Team.tsx';

/** `key`: które pole otworzyło listę, `from`: dokąd wraca fokus po jej zamknięciu. */
type Picking = MenuState & { key: string; from: HTMLElement };

const KINDS = ['coordinator', 'programmer', 'reviewer', 'data'] as const;

/** Dostawca, model i wysiłek każdego agenta w standardowych rolach. Własne role przechodzą dalej bez zmian. */
function TeamPick({ team, standard, accounts, change, menu, openMenu }: { team: s.Config; standard: s.Role[]; accounts: s.Accounts; change: (team: s.Config) => void; menu?: Picking; openMenu: (menu?: Picking) => void }) {
  const byDefault = t('default', 'domyślny', 'predeterminado');
  const row = (agent: s.Agent, i: number, alone: boolean) => {
    const set = (next: s.Agent) => change({ ...team, agents: team.agents.map((a) => (a === agent ? next : a)) });
    const model = (id: string) => set(s.switchModel(accounts, agent, id));
    const field = (kind: string, value: string, items: () => Item[], more: { tool?: s.Tool; title?: string; disabled?: boolean; custom?: (typed: string) => void } = {}) => {
      const key = `${agent.role} ${i} ${kind}`;
      return (
        <button
          type="button"
          className="pick-field"
          title={more.title}
          disabled={more.disabled}
          aria-haspopup="menu"
          aria-expanded={menu?.key === key}
          aria-label={`${kind}, ${agent.name}: ${value}`}
          // drugie kliknięcie zamyka listę, zamiast otworzyć ją od nowa
          onMouseDown={(e) => menu?.key === key && e.stopPropagation()}
          onClick={(e) => {
            if (menu?.key === key) return openMenu(undefined);
            const { left, top, bottom, width } = e.currentTarget.getBoundingClientRect();
            openMenu({ key, from: e.currentTarget, x: left, y: bottom + 4, anchor: { top, width }, items, custom: more.custom });
          }}
        >
          {more.tool && <Avatar name="" color="" tool={more.tool} size={28} />}
          <span>{value}</span>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
        </button>
      );
    };
    return (
      <div className="agent-pick" key={i}>
        {field(t('Provider', 'Dostawca', 'Proveedor'), s.TITLES[agent.tool], () => toolItems(team, accounts, agent, change), { tool: agent.tool })}
        {field('Model', s.modelLabel(accounts, agent) || byDefault, () => modelItems(accounts, agent, model), { title: agent.model, custom: model })}
        {field(t('Effort', 'Wysiłek', 'Esfuerzo'), agent.effort || byDefault, () => effortItems(accounts, agent, (effort) => set({ ...agent, effort })), { disabled: !s.effortsFor(accounts, agent.tool, agent.model).length })}
        <button type="button" className="pick-remove" hidden={alone} title={t('Remove', 'Usuń', 'Quitar')} aria-label={`${t('Remove', 'Usuń', 'Quitar')}: ${agent.name}`} onClick={() => change({ ...team, agents: team.agents.filter((a) => a !== agent) })}>×</button>
      </div>
    );
  };
  return (
    <fieldset className="pick-team" aria-label={t('Team', 'Zespół', 'Equipo')}>
      {KINDS.map((kind) => {
        const role = [...team.roles, ...standard].find((r) => s.isRole(r.name, kind));
        if (!role) return null;
        const agents = team.agents.filter((a) => a.role === role.name);
        const label = s.roleLabel(role.name);
        const tools = s.TOOLS.filter((x) => s.fits(role.name, x));
        const tool = tools.find((x) => accounts[x]?.loggedIn) ?? tools[0];
        return (
          <div className="pick-role" key={kind}>
            <h3>
              {label}{agents.length > 1 && ` — ${agents.length}`}
              {(kind === 'programmer' || !agents.length) && (
                <button type="button" className="pick-add" aria-label={`${t('Add', 'Dodaj', 'Añadir')}: ${label}`} onClick={() => change(s.addToRole(team, standard, role, tool))}>+ {t('Add', 'Dodaj', 'Añadir')}</button>
              )}
            </h3>
            <div className="pick-card">
              {agents.map((agent, i) => row(agent, i, agents.length === 1 && kind !== 'data'))}
              {!agents.length && <small>{t('none', 'brak', 'ninguno')}</small>}
            </div>
          </div>
        );
      })}
    </fieldset>
  );
}

/** `current`: ustawienia otwartego projektu; nowy proponujemy obok niego i z takim samym zespołem. */
export function AddProject({ current, accounts, add, close }: { current?: s.Config; accounts: s.Accounts; add: (folder: string, team?: s.Config, fresh?: boolean) => void; close: () => void }) {
  const near = current?.folder;
  useLayer(close);
  const [team, setTeam] = useState(current);
  const [standard, setStandard] = useState<s.Role[]>([]);
  const [menu, setMenu] = useState<Picking>();
  const closeMenu = useCallback(() => (menu?.from.focus(), setMenu(undefined)), [menu]);
  // klawiaturą: lista dostaje fokus od razu (pole szukania bierze go samo)
  useEffect(() => void (menu && !menu.custom && document.querySelector<HTMLElement>('.menu button:not(:disabled)')?.focus()), [menu]);
  const [fresh, setFresh] = useState(false);
  const [name, setName] = useState('');
  const [parent, setParent] = useState(near ? s.parentOf(near) : '');
  const [error, setError] = useState('');
  useEffect(() => {
    void invoke<s.Role[]>('default_roles').then(setStandard, () => {});
    // pierwszy projekt nie ma z czego skopiować zespołu: układa go zaplecze z programów, które tu są
    if (!current) void invoke<[s.Config, boolean]>('first_team').then(([first]) => setTeam(first), () => {});
    // pierwszy projekt: nie ma obok czego, więc folder domowy
    if (!near) invoke<{ path: string }>('list_dirs', { path: '' }).then((home) => setParent((now) => now || home.path), () => {});
  }, []);

  const existing = async () => {
    const folder = await invoke<string | null>('pick_folder');
    // zamknięte okno wyboru wraca do pytania
    if (folder) (add(folder), close());
  };
  const place = async () => {
    const folder = await invoke<string | null>('pick_folder', { parent: true });
    if (folder) (setParent(folder), setError(''));
  };
  const create = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !parent) return;
    invoke<string>('project_create', { parent, name }).then((folder) => (add(folder, team, true), close()), (problem) => setError(String(problem)));
  };

  const title = fresh ? t('New project', 'Nowy projekt', 'Proyecto nuevo') : t('Add project', 'Dodaj projekt', 'Añadir proyecto');
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && !menu && close()}>
      <form className={fresh ? 'window add-project fresh' : 'window add-project'} role="dialog" aria-modal="true" aria-label={title} onSubmit={create}>
        <h2>{title}</h2>
        {fresh ? (
          <>
            <label>
              {t('Name', 'Nazwa', 'Nombre')}
              <input autoFocus maxLength={60} value={name} placeholder={t('e.g. my-shop', 'np. moj-sklep', 'p. ej. mi-tienda')} onChange={(e) => (setName(e.target.value), setError(''))} />
            </label>
            <div className="place">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
              <small title={parent} aria-label={`${t('Location', 'Miejsce', 'Ubicación')}: ${parent}`}>{parent}</small>
              <button type="button" onClick={place}>{t('Change', 'Zmień', 'Cambiar')}</button>
            </div>
            {team && <TeamPick team={team} standard={standard} accounts={accounts} change={setTeam} menu={menu} openMenu={setMenu} />}
            {error && <p className="error" role="alert">{error}</p>}
            <div className="buttons">
              <button type="button" onClick={() => (setFresh(false), setError(''))}>{t('Back', 'Wstecz', 'Atrás')}</button>
              <button className="primary" disabled={!name.trim() || !parent}>{t('Create', 'Utwórz', 'Crear')}</button>
            </div>
          </>
        ) : (
          <>
            <button type="button" className="option" autoFocus onClick={() => setFresh(true)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
              <span>
                <b>{t('New project', 'Nowy projekt', 'Proyecto nuevo')}</b>
                <small>{t('Koordo creates an empty folder', 'Koordo założy pusty folder', 'Koordo crea una carpeta vacía')}</small>
              </span>
            </button>
            <button type="button" className="option" onClick={existing}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
              <span>
                <b>{t('Existing project', 'Istniejący projekt', 'Proyecto existente')}</b>
                <small>{t('Pick a folder on this computer', 'Wybierz folder z tego komputera', 'Elige una carpeta de este equipo')}</small>
              </span>
            </button>
            <div className="buttons">
              <button type="button" onClick={close}>{t('Cancel', 'Anuluj', 'Cancelar')}</button>
            </div>
          </>
        )}
      </form>
      {/* poza formularzem: przyciski listy nie mogą go wysłać */}
      {menu && <Menu menu={menu} close={closeMenu} />}
    </div>
  );
}
