import type { CliUpdate, Program, Tool } from './types.ts';

export async function startAfterUpdate(update: CliUpdate | undefined, tool: Tool, stillWanted: () => boolean, start: () => Promise<void>) {
  if (update?.tool === tool) {
    // Błąd pokazuje panel aktualizacji. Zadanie może ruszyć na dotychczasowej wersji.
    await update.finished.catch(() => {});
    if (!stillWanted()) return;
  }
  await start();
}

export function visibleUpdates<T extends { key: string; done: boolean }>(rows: T[], closed: string[]) {
  return rows.some((row) => row.done || !closed.includes(row.key)) ? rows : [];
}

/** Których brakujących programów potrzebuje ten zespół; git przydaje się każdemu, a GitHub CLI każdemu poza projektami z GitLaba. */
export function needed(missing: Program[], tools: Tool[], gitlab = false): Program[] {
  const used = tools.map((tool) => (tool === 'ollama' || tool === 'llamacpp' ? 'opencode' : tool));
  // Node, Pythona, Rusta i Roblox Studio zaplecze zgłasza tylko wtedy, gdy projekt ich potrzebuje
  return missing.filter((program) => program === 'git' || program === 'node' || program === 'python' || program === 'rust' || program === 'roblox' || program === (gitlab ? 'glab' : 'gh') || used.some((tool) => tool === program));
}

/**
 * Zadania `shared` idą jedno po drugim, bo dwie instalacje naraz mogą popsuć wspólny folder npm; pozostałe ruszają od razu.
 * Ten sam klucz drugi raz nie wchodzi; błąd nie zatrzymuje reszty. `changed` dostaje wszystkie klucze i te, które jeszcze czekają.
 */
export function oneByOne<K, T>(changed: (keys: K[], waiting: K[]) => void) {
  const going = new Map<K, Promise<T>>();
  const waiting = new Set<K>();
  let last: Promise<T> | undefined;
  const tell = () => changed([...going.keys()], [...waiting]);
  return (key: K, run: () => Promise<T>, shared: boolean): Promise<T> => {
    const same = going.get(key);
    if (same) return same;
    const before = shared ? last : undefined;
    if (before) waiting.add(key);
    const start = () => {
      if (waiting.delete(key)) tell();
      return run();
    };
    const next = (before ? before.then(() => {}, () => {}) : Promise.resolve()).then(start).finally(() => {
      going.delete(key);
      if (last === next) last = undefined;
      tell();
    });
    if (shared) last = next;
    going.set(key, next);
    tell();
    return next;
  };
}
