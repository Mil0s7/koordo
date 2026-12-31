// Okno po kliknięciu „+”: nowy pusty projekt albo folder, który już jest na dysku.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { t } from './i18n.ts';
import { useLayer } from './layers.ts';
import * as s from './state.ts';
import { Avatar, prefill } from './Chat.tsx';
import { Menu, under, type Item, type MenuState } from './Menu.tsx';
import { Modal } from './Modal.tsx';
import { effortItems, modelItems, toolItems } from './Team.tsx';
import { scaffoldOf, starterBrief, type Starter } from './state/starters.ts';
import { StarterGallery } from './Starters.tsx';
import type { Talk } from './Advisor.tsx';

const KINDS = ['coordinator', 'programmer', 'reviewer', 'data'] as const;

/** Dostawca, model i wysiłek każdego agenta w standardowych rolach. Własne role przechodzą dalej bez zmian. */
function TeamPick({ team, standard, accounts, change, openMenu }: { team: s.Config; standard: s.Role[]; accounts: s.Accounts; change: (team: s.Config) => void; openMenu: (menu: MenuState) => void }) {
  const byDefault = t('default', 'domyślny', 'predeterminado');
  const row = (agent: s.Agent, i: number, alone: boolean) => {
    const set = (next: s.Agent) => change({ ...team, agents: team.agents.map((a) => (a === agent ? next : a)) });
    const model = (id: string) => set(s.switchModel(accounts, agent, id));
    const field = (kind: string, value: string, items: () => Item[], more: { tool?: s.Tool; title?: string; disabled?: boolean; custom?: (typed: string) => void } = {}) => {
      return (
        <button
          type="button"
          className="pick-field"
          title={more.title}
          disabled={more.disabled}
          aria-haspopup="listbox"
          aria-label={`${kind}, ${agent.name}: ${value}`}
          onClick={(e) => openMenu({ ...under(e.currentTarget), list: true, items, custom: more.custom })}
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
export function AddProject({ current, accounts, add, close }: { current?: s.Config; accounts: s.Accounts; add: (folder: string, team?: s.Config, fresh?: boolean, starter?: string) => void; close: () => void }) {
  const near = current?.folder;
  useLayer(close);
  const [team, setTeam] = useState(current);
  const [standard, setStandard] = useState<s.Role[]>([]);
  const [menu, setMenu] = useState<MenuState>();
  const [fresh, setFresh] = useState(false);
  const [name, setName] = useState('');
  const [parent, setParent] = useState(near ? s.parentOf(near) : '');
  const [error, setError] = useState('');
  // kreator pobiera paczki z sieci, więc trwa od kilku sekund do ponad minuty
  const [making, setMaking] = useState(false);
  const [gallery, setGallery] = useState(false);
  const [starter, setStarter] = useState<Starter>();
  const [last, setLast] = useState<Starter>();
  // tutaj, żeby „Wstecz” z formularza wracało do tej samej rozmowy
  const [talk, setTalk] = useState<Talk>({ draft: '', posts: [] });
  const galleryOpen = gallery && !starter;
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
    if (!name.trim() || !parent || making) return;
    const scaffold = starter && scaffoldOf(starter);
    setError('');
    setMaking(true);
    (scaffold ? invoke<string>('starter_create', { parent, name, scaffold }) : invoke<string>('project_create', { parent, name })).then((folder) => {
      if (starter) prefill(folder, starterBrief(starter));
      add(folder, team, true, starter?.id);
      close();
    }, (problem) => (setError(String(problem)), setMaking(false)));
  };

  const title = galleryOpen ? t('Choose a starter', 'Wybierz starter', 'Elige una plantilla') : fresh ? t('New project', 'Nowy projekt', 'Proyecto nuevo') : t('Add project', 'Dodaj projekt', 'Añadir proyecto');
  return (
    <Modal close={() => !menu && close()}>
      <form className={`window add-project${galleryOpen ? ' prefs gallery' : fresh ? ' fresh' : ''}`} role="dialog" aria-modal="true" aria-label={title} onSubmit={create}>
        {!galleryOpen && <h2>{title}</h2>}
        {galleryOpen ? (
          <StarterGallery start={last} pick={(picked) => (setStarter(picked), setLast(picked), setFresh(true))} close={close} advisor={{ talk, setTalk, accounts, team, openMenu: setMenu }} />
        ) : fresh ? (
          <>
            {starter && (
              <p><b>{starter.name}</b> · {starter.chips.join(' · ')}</p>
            )}
            <label>
              {t('Name', 'Nazwa', 'Nombre')}
              <input autoFocus maxLength={60} value={name} placeholder={t('e.g. my-shop', 'np. moj-sklep', 'p. ej. mi-tienda')} onChange={(e) => (setName(e.target.value), setError(''))} />
            </label>
            <div className="place">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
              <small title={parent} aria-label={`${t('Location', 'Miejsce', 'Ubicación')}: ${parent}`}>{parent}</small>
              <button type="button" onClick={place}>{t('Change', 'Zmień', 'Cambiar')}</button>
            </div>
            {team && <TeamPick team={team} standard={standard} accounts={accounts} change={setTeam} openMenu={setMenu} />}
            {error && <p className="error" role="alert">{error}</p>}
            {making && starter && <p className="making" role="status">{t('Creating the project. It usually takes a few seconds, sometimes over a minute.', 'Tworzę projekt. Zwykle trwa to kilka sekund, czasem ponad minutę.', 'Creando el proyecto. Suele tardar unos segundos, a veces más de un minuto.')}</p>}
            <div className="buttons">
              <button type="button" disabled={making} onClick={() => (starter ? (setGallery(true), setStarter(undefined), setError('')) : (setFresh(false), setError('')))}>{t('Back', 'Wstecz', 'Atrás')}</button>
              <button className="primary" disabled={!name.trim() || !parent || making}>{making ? t('Creating…', 'Tworzę…', 'Creando…') : t('Create', 'Utwórz', 'Crear')}</button>
            </div>
          </>
        ) : (
          <>
            <button type="button" className="option" onClick={() => setGallery(true)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l9 5-9 5-9-5 9-5zm-9 9l9 5 9-5" /></svg>
              <span>
                <b>{t('From a starter', 'Ze startera', 'Desde una plantilla')}</b>
                <small>{t('Pick a ready-made stack with integrations', 'Wybierz gotowy stack z integracjami', 'Elige una plantilla con integraciones')}</small>
              </span>
            </button>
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
      {menu && <Menu menu={menu} close={() => setMenu(undefined)} />}
    </Modal>
  );
}
