import type { Tool } from './types.ts';

/** Jedno okno limitu: ile minut trwa, ile procent zużyte i kiedy się zeruje (ms). `group`: których modeli dotyczy, gdy agent ma osobne limity dla kilku grup. */
export type Limit = { minutes: number; pct: number; resets: number; group?: string };
export type Usage = { tool: Tool; limits: Limit[] };

/** Okna limitów Antigravity (`agy usage`): nazwa okna na minuty. */
const AGY_WINDOWS: Record<string, number> = { hourly: 60, '5h': 300, daily: 1440, weekly: 10080, monthly: 43200 };

/** Czyta odpowiedź Anthropic (albo cache linii statusu), linię z logu Codex oraz odpowiedzi OpenCode Go i Antigravity. Okno po terminie resetu liczy od zera. */
export function parseUsage([claude, codex, opencode, agy]: [string, string, string, string], now: number): Usage[] {
  const json = (text: string) => {
    try {
      return JSON.parse(text);
    } catch {
      return undefined;
    }
  };
  const limit = (minutes: number, pct: unknown, resets: number): Limit[] =>
    typeof pct === 'number' && resets ? [{ minutes, pct: resets > now ? Math.min(100, Math.max(0, pct)) : 0, resets }] : [];
  const c = json(claude);
  const x = json(codex)?.payload?.rate_limits;
  const o = json(opencode)?.usage;
  // `agy` podaje, ile limitu zostało, a panel pokazuje, ile zużyto
  const found = json(agy)?.command?.data?.groups;
  const groups: any[] = Array.isArray(found) ? found : [];
  const all: Usage[] = [
    {
      tool: 'claude',
      limits: ([[300, c?.five_hour ?? c?.limit_5h ?? c?.raw?.five_hour], [10080, c?.seven_day ?? c?.limit_7d ?? c?.raw?.seven_day]] as const).flatMap(
        ([minutes, w]) => limit(minutes, w?.pct ?? w?.utilization, Date.parse(w?.resets_at) || 0),
      ),
    },
    { tool: 'codex', limits: [x?.primary, x?.secondary].flatMap((w) => limit(w?.window_minutes, w?.used_percent, w?.resets_at * 1000 || 0)) },
    {
      tool: 'opencode',
      limits: ([[300, o?.rolling], [10080, o?.weekly], [43200, o?.monthly]] as const).flatMap(
        ([minutes, w]) => limit(minutes, w?.percent, Date.parse(w?.resetsAt) || 0),
      ),
    },
    {
      tool: 'agy',
      limits: groups.flatMap((group) =>
        (Array.isArray(group?.buckets) ? group.buckets : []).flatMap((w: any) => {
          const minutes = AGY_WINDOWS[w?.window] ?? 0;
          const limits = minutes ? limit(minutes, typeof w?.remaining_fraction === 'number' ? (1 - w.remaining_fraction) * 100 : undefined, Date.parse(w?.reset_time) || 0) : [];
          return groups.length > 1 && typeof group.name === 'string' ? limits.map((l) => ({ ...l, group: group.name as string })) : limits;
        }),
      ),
    },
  ];
  return all.filter((u) => u.limits.length > 0);
}

/** Zużycie jednego modelu w jednej godzinie UTC („2026-12-23T02”); `cost` w dolarach, brak to nieznana cena. */
export type SpendingRow = { hour: string; tool: Tool; model: string; input: number; output: number; read: number; write: number; cost: number | null };
export type SpendingModel = Omit<SpendingRow, 'hour'>;
export type SpendingDay = { day: string; tokens: number; cost: number; models: SpendingModel[] };
export const tokensOf = (r: Pick<SpendingRow, 'input' | 'output' | 'read' | 'write'>) => r.input + r.output + r.read + r.write;

/** Jeden wpis na model, bez zmieniania tego, co dostał. */
export function spendingModels(rows: SpendingModel[]): SpendingModel[] {
  const models = new Map<string, SpendingModel>();
  for (const r of rows) {
    const id = `${r.tool} ${r.model}`;
    const same = models.get(id);
    if (!same) models.set(id, { ...r });
    else {
      for (const key of ['input', 'output', 'read', 'write'] as const) same[key] += r[key];
      if (r.cost !== null) same.cost = (same.cost ?? 0) + r.cost;
    }
  }
  return [...models.values()];
}

/** Ostatnie dni według zegara użytkownika, od najstarszego, razem z tymi bez pracy. Jeden dzień to dzisiejsze godziny („2026-12-23T14”). */
export function spendingDays(rows: SpendingRow[], now: number, length = 30): SpendingDay[] {
  const two = (n: number) => String(n).padStart(2, '0');
  const local = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}${length === 1 ? `T${two(d.getHours())}` : ''}`;
  const found = new Map<string, SpendingModel[]>();
  for (const { hour, ...r } of rows) {
    const day = local(new Date(`${hour}:00:00Z`));
    found.set(day, [...(found.get(day) ?? []), r]);
  }
  return Array.from({ length: length === 1 ? 24 : length }, (_, i) => {
    const date = new Date(now);
    if (length === 1) date.setHours(i, 0);
    else date.setDate(date.getDate() - (length - 1 - i));
    const day = local(date);
    const models = spendingModels(found.get(day) ?? []);
    return { day, models, tokens: models.reduce((sum, m) => sum + tokensOf(m), 0), cost: models.reduce((sum, m) => sum + (m.cost ?? 0), 0) };
  });
}

/** 300 → „5h”, 10080 → „7d”. */
export const windowName = (minutes: number) => (minutes % 1440 === 0 ? `${minutes / 1440}d` : `${Math.round(minutes / 60)}h`);

/** Ile zostało do resetu: „2 d 3 h”, „4 h 10 min”, „5 min”. */
export function until(resets: number, now: number): string {
  const min = Math.max(0, Math.ceil((resets - now) / 60_000));
  if (min >= 1440) return `${Math.floor(min / 1440)} d ${Math.floor((min % 1440) / 60)} h`;
  return min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`;
}
