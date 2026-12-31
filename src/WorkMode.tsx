import { t } from './i18n.ts';
import type { MenuState } from './Menu.tsx';
import * as s from './state.ts';
import { effortItems, modelItems } from './pickers.ts';

export type ModeControls = {
  changeMode: (solo: s.Solo | undefined, selected: string) => void;
  handover: () => void;
};

export function WorkMode({ project, accounts, recipient, openMenu, changeMode, handover }: ModeControls & {
  project: s.Project;
  accounts: s.Accounts;
  recipient: string;
  openMenu: (event: React.MouseEvent, items: MenuState['items']) => void;
}) {
  const { config, solo } = project;
  const agent = config.agents.find(a => a.name === recipient);
  const current = agent && s.soloAgent(agent, solo);
  const model = current && (s.modelLabel(accounts, current) || t('Default', 'Domyślny', 'Predeterminado'));
  const team = t('Team', 'Zespół', 'Equipo');
  const pick = (id: string) => {
    if (!agent) return;
    const { name, tool, model, effort } = s.switchModel(accounts, agent, id);
    changeMode({ choice: { name, tool, model, effort } }, name);
  };
  const pass = t('Hand off to team', 'Przekaż zespołowi', 'Pasar al equipo');
  return (
    <div className="work-mode">
      <div role="group" aria-label={t('Work mode', 'Tryb pracy', 'Modo de trabajo')}>
        <button type="button" aria-label="Solo" aria-pressed={!!solo} onClick={() => !solo && changeMode({}, recipient)}
          title={t('Solo · Works like the CLI itself. Mention @someone to get their help', 'Solo · Działa jak samo CLI. Oznacz @kogoś, żeby pomógł', 'Solo · Funciona como la propia CLI. Menciona a @alguien para que ayude')}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9 1 3 9h4l-1 6 7-9H9z" /></svg><span>Solo</span>
        </button>
        <button type="button" aria-label={team} aria-pressed={!solo} onClick={() => solo && changeMode(undefined, s.starter(config))}
          title={t('Team workflow', 'Zespół · Pełny przebieg pracy', 'Flujo de trabajo del equipo')}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="6" cy="5" r="2.5"/><path d="M1 14v-1a5 4 0 0 1 10 0v1M11 3a2.5 2.5 0 0 1 0 5m1 2q3 0 3 4"/></svg><span>{team}</span>
        </button>
      </div>
      {s.soloTask(project) && <button type="button" className="handover" onClick={handover} title={pass} aria-label={pass}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 13V9a3 3 0 0 1 3-3h9m-4-4 4 4-4 4" /></svg>
        <span>{pass}</span>
      </button>}
      {current && <button type="button" className={`mode-choice${solo ? '' : ' is-hidden'}`} title={model} aria-label={model} aria-haspopup="menu"
        aria-hidden={!solo || undefined} disabled={!solo} tabIndex={solo ? undefined : -1}
        onClick={e => openMenu(e, () => [
          { label: t('Default', 'Domyślny', 'Predeterminado'), checked: !current.model, onClick: () => pick('') },
          { label: 'Model', custom: pick, children: modelItems(accounts, current, pick) },
          { label: t('Effort', 'Wysiłek', 'Esfuerzo'), children: effortItems(accounts, current, (effort) => changeMode({ choice: { name: current.name, tool: current.tool, model: current.model, effort } }, current.name)) },
        ])}>
        <span>{model}</span>
        <svg className="model-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="m8 1 6 3.5v7L8 15l-6-3.5v-7L8 1Zm0 14V8L2 4.5M8 8l6-3.5" /></svg>
        <svg className="chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="m3 5 3 3 3-3" /></svg>
      </button>}
    </div>
  );
}
