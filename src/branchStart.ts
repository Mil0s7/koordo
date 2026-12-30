export type Draft = { branch: string; files: string[]; revision: string };
export type Choice = 'save' | 'keep' | 'retry';
type View = { draft?: Draft; changed?: boolean; error?: string; busy?: boolean };
type Request = { revision?: string; keep?: boolean };
type Gate = {
  runs: Set<number>;
  view?: View;
  choose?: (choice: Choice | undefined) => void;
  finished: Promise<void>;
};

// Równoległe zadania programistów z jednej rozmowy korzystają z jednej gałęzi i jednej decyzji.
const gates = new Map<string, Gate>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(fn => fn());
export function subscribeBranch(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
const gateFor = (run: number) => [...gates.values()].find(gate => gate.runs.has(run));
export function branchStatus(folder: string) {
  return gates.get(folder)?.view;
}
export function waitingForBranch(run?: number) {
  return run !== undefined && !!gateFor(run)?.view;
}
export function branchView(run: number) {
  const gate = gateFor(run);
  return gate?.runs.values().next().value === run ? gate?.view : undefined;
}
export function chooseBranch(run: number, choice: Choice) {
  gateFor(run)?.choose?.(choice);
}
export function cancelBranch(run: number) {
  const gate = gateFor(run);
  if (!gate) return;
  gate.runs.delete(run);
  if (!gate.runs.size) gate.choose?.(undefined);
  notify();
}

export function prepareBranch(folder: string, run: number, start: (request: Request) => Promise<Draft | null>, decided: (choice: 'save' | 'keep', branch: string) => void) {
  const current = gates.get(folder);
  if (current?.runs.size) {
    current.runs.add(run);
    notify();
    return current.finished;
  }
  const gate: Gate = { runs: new Set([run]), finished: Promise.resolve() };
  gates.set(folder, gate);
  const wait = (view: View) => new Promise<Choice | undefined>(resolve => {
    gate.view = view;
    gate.choose = choice => {
      gate.choose = undefined;
      gate.view = { ...view, busy: true };
      notify();
      resolve(choice);
    };
    notify();
  });
  const prepare = async () => {
    let request: Request = {};
    let previous: Draft | undefined;
    while (gate.runs.size) {
      let draft: Draft | null;
      try {
        draft = await start(request);
      } catch (error) {
        if (!gate.runs.size || !await wait({ error: String(error) })) return;
        request = {};
        previous = undefined;
        continue;
      }
      if (!gate.runs.size) return;
      if (!draft) {
        if (previous) decided(request.keep ? 'keep' : 'save', previous.branch);
        return;
      }
      const choice = await wait({ draft, changed: !!previous });
      if (!choice) return;
      previous = draft;
      request = { revision: draft.revision, keep: choice === 'keep' };
    }
  };
  gate.finished = prepare().finally(() => {
    if (gates.get(folder) === gate) gates.delete(folder);
    notify();
  });
  return gate.finished;
}
