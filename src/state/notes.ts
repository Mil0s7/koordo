import type { Kind, Note } from './types.ts';

/** Dni od poniedziałku w tygodniu pierwszego commita (12–52 tygodnie temu) do dziś z liczbą commitów; `level` 0–4 to odcień względem najbardziej pracowitego dnia. */
export function commitDays(commits: string[], today: string) {
  const counts = new Map<string, number>();
  for (const day of commits) counts.set(day, (counts.get(day) ?? 0) + 1);
  const end = new Date(today);
  const week = ((end.getUTCDay() + 6) % 7) + 1;
  const first = Math.min(...commits.map((day) => Date.parse(day)));
  const weeks = Math.ceil(((end.getTime() - first) / 86_400_000 + 1 - week) / 7);
  const length = Math.min(52, Math.max(12, weeks)) * 7 + week;
  const days = Array.from({ length }, (_, i) => {
    const day = new Date(end.getTime() - (length - 1 - i) * 86_400_000).toISOString().slice(0, 10);
    return { day, count: counts.get(day) ?? 0 };
  });
  const most = Math.max(...days.map((d) => d.count));
  return days.map((d) => ({ ...d, level: most && Math.ceil((4 * d.count) / most) }));
}

/** Ręczna zmiana wpisu na tablicy: przestaje być potwierdzony przez sprawdzenia. */
const edited = (notes: Note[], id: string, change: (n: Note) => Partial<Note>) => notes.map((n) => (n.id === id ? { ...n, ...change(n), verified: undefined } : n));
export const ticked = (notes: Note[], id: string) => edited(notes, id, (n) => ({ done: !n.done }));
export const movedTo = (notes: Note[], id: string, kind: Kind) => edited(notes, id, () => ({ kind }));
export type NoteChange = { put: Note[]; drop: string[] };

/** Co zmieniło kliknięcie w tablicę: tylko to idzie dalej, więc wpis dodany w międzyczasie przez agenta zostaje. */
export function noteChange(before: Note[], after: Note[]): NoteChange {
  const old = new Map(before.map((n) => [n.id, n]));
  const kept = new Set(after.map((n) => n.id));
  return { put: after.filter((n) => old.get(n.id) !== n), drop: before.filter((n) => !kept.has(n.id)).map((n) => n.id) };
}

export function changeNotes(notes: Note[], { put, drop }: NoteChange): Note[] {
  const next = new Map(put.map((n) => [n.id, n]));
  const known = new Set(notes.map((n) => n.id));
  return [...notes.filter((n) => !drop.includes(n.id)).map((n) => next.get(n.id) ?? n), ...put.filter((n) => !known.has(n.id))];
}

/** Cofnięcie usunięcia: wpis wraca na swoje miejsce. */
export const returnNote = (notes: Note[], note: Note, at: number): Note[] =>
  notes.some((n) => n.id === note.id) ? notes : [...notes.slice(0, at), note, ...notes.slice(at)];
