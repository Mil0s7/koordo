export type AssetsChoice = 'granted' | 'skip';
type Gate = {
  runs: Set<number>;
  waiting?: boolean;
  resolve?: (choice: AssetsChoice | undefined) => void;
  finished: Promise<void>;
};

// Równoległe zadania programistów z tego samego folderu dzielą jedną bramę dostępu Studio.
const gates = new Map<string, Gate>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(fn => fn());

export function subscribeAssets(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

const gateFor = (run: number) => [...gates.values()].find(gate => gate.runs.has(run));

export function assetsWaiting(folder: string) {
  return !!gates.get(folder)?.waiting;
}

export function waitingForAssets(run?: number) {
  return run !== undefined && !!gateFor(run)?.waiting;
}

export function releaseAssets(folder: string) {
  gates.get(folder)?.resolve?.('granted');
}

export function skipAssets(folder: string) {
  gates.get(folder)?.resolve?.('skip');
}

export function cancelAssets(run: number) {
  const gate = gateFor(run);
  if (!gate) return;
  gate.runs.delete(run);
  if (!gate.runs.size) gate.resolve?.(undefined);
  notify();
}

export function prepareAssets(
  folder: string,
  run: number,
  needsGate: () => Promise<boolean>,
  decided: (choice: AssetsChoice) => void,
) {
  const current = gates.get(folder);
  if (current?.runs.size) {
    current.runs.add(run);
    notify();
    return current.finished;
  }
  const gate: Gate = { runs: new Set([run]), finished: Promise.resolve() };
  gates.set(folder, gate);
  const prepare = async () => {
    const blocked = await needsGate().catch(() => false);
    if (!gate.runs.size || !blocked) return;
    const choice = await new Promise<AssetsChoice | undefined>(resolve => {
      gate.waiting = true;
      gate.resolve = value => {
        gate.resolve = undefined;
        gate.waiting = false;
        notify();
        resolve(value);
      };
      notify();
    });
    if (choice && gate.runs.size) decided(choice);
  };
  gate.finished = prepare().finally(() => {
    if (gates.get(folder) === gate) gates.delete(folder);
    notify();
  });
  return gate.finished;
}
