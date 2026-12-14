// Jedna wiadomość kanału Supabase ma limit, więc dłuższe polecenia i odpowiedzi (np. obrazki) idą w częściach.
export function split(text: string, size = 60_000): string[] {
  const parts: string[] = [];
  for (let i = 0; i < text.length; i += size) parts.push(text.slice(i, i + size));
  return parts.length ? parts : [''];
}

export type Part = { id: string; i: number; n: number; part: string };

/** Zbiera części; oddaje całość, gdy przyszła ostatnia brakująca. */
export function collector() {
  const open = new Map<string, string[]>();
  return ({ id, i, n, part }: Part): string | undefined => {
    if (!(Number.isInteger(n) && n > 0 && n <= 400 && Number.isInteger(i) && i >= 0 && i < n) || typeof part !== 'string') return;
    const parts = open.get(id) ?? Array<string>(n);
    parts[i] = part;
    open.set(id, parts);
    if (Object.keys(parts).length < n) return;
    open.delete(id);
    return parts.join('');
  };
}
