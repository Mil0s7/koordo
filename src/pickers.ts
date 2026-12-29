// Listy wyboru modelu i wysiłku: wspólne dla menu agenta, okna projektu i paska czatu.
import { t } from './i18n.ts';
import type { Item } from './Menu.tsx';
import * as s from './state.ts';

export function modelItems(accounts: s.Accounts, agent: s.Agent, pick: (id: string) => void): Item[] {
  const account = accounts[agent.tool];
  if (!account) return [{ label: t('loading the list…', 'wczytuję listę…', 'cargando la lista…'), disabled: true }];
  return [{ id: '', label: t('default', 'domyślny', 'predeterminado') }, ...account.models].map((m) => ({ label: m.label, checked: agent.model === m.id, onClick: () => pick(m.id) }));
}

export function effortItems(accounts: s.Accounts, agent: s.Agent, pick: (effort: string) => void): Item[] {
  const efforts = s.effortsFor(accounts, agent.tool, agent.model);
  // w Antigravity model z poziomami zawsze ma któryś wybrany
  return [...(agent.tool === 'agy' && efforts.length ? [] : ['']), ...efforts].map((effort) => ({ label: effort || t('default', 'domyślny', 'predeterminado'), checked: agent.effort === effort, onClick: () => pick(effort) }));
}
