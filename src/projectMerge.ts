import { chatNumber, idle, mainOf, mergeNow, type Project, type State } from './state.ts';

export type MergePreview = { branch: string; base: string; revision: string; status: 'ready' | 'manual' | 'blocked' | 'conflict' };
export type PickedBranch = { folder: string; preview: MergePreview };

// Tylko samodzielna komenda otwiera kartę. Pytania i złożone polecenia nadal idą do agenta.
export const wantsProjectMerge = (text: string) =>
  /^(?:scal(?:uj)? (?:cały projekt|projekt|(?:wszystkie |gotowe )?(?:zmiany|gałęzie|okna))|merge (?:the |all |ready )?(?:project|branches|changes|windows)|fusiona(?:r)? (?:el proyecto|(?:todas las |las )?(?:ramas|ventanas)))[.!]?$/iu.test(text.trim().replace(/\s+/g, ' '));

export function queueMerges(state: State, root: string, picks: PickedBranch[]): State {
  const main = state.projects.find(p => p.config.folder === root);
  if (!main || !idle(main) || !picks.length || state.projects.some(p => mainOf(p.config.folder) === root && p.merge !== undefined)) return state;
  const selected = new Map<string, MergePreview>();
  for (const { folder, preview } of picks) {
    const p = state.projects.find(p => p.config.folder === folder);
    if (!p || folder === root || mainOf(folder) !== root || !idle(p)) return state;
    if (preview.status !== 'ready' && !(picks.length === 1 && preview.status === 'manual')) return state;
    if (p.unproven && picks.length > 1) return state;
    selected.set(folder, preview);
  }
  return { ...state, projects: state.projects.map(p => {
    if (p === main) return { ...p, mergeChecks: 'merging' as const };
    const preview = selected.get(p.config.folder);
    return preview ? { ...mergeNow(p, preview.branch), mergePreview: preview } : p;
  }) };
}

export const windowNumber = (p: Project) => '#' + chatNumber(p.config.folder);
