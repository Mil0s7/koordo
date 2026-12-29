import { isFailure } from './state/posts.ts';
import { type Post, RED } from './state/types.ts';

export type Milestone = { state: 'done' | 'failed' | 'wait'; text: string };

/** Krótki wpis Koordo jako kroki karty; pusta lista zostawia zwykłą wiadomość. */
export function milestones(post: Post): Milestone[] {
  if (post.author !== 'koordo' || post.retry || post.resume || post.asked || post.images || post.reply || post.text.includes('\n')) return [];
  // błąd bez recenzji ma własny przycisk albo wymaga Twojej uwagi
  if (isFailure(post) || (post.color === RED && !post.review)) return [];
  // zapowiedź drugiego wdrożenia (useAppEvents.ts), jedyny krok bez znaku na początku
  if (/^Cloudflare (builds|buduje|compila) /.test(post.text)) return [{ state: 'wait', text: post.text }];
  const rows: Milestone[] = [];
  let rest = post.text;
  // „✓ test ✓ build ✓ recenzja”: osobne kroki tylko z początkowych jednowyrazowych znaków, bo dalej może być tytuł commita
  for (let mark; (mark = /^([✓✗]) (\S+) (?=[✓✗] )/.exec(rest)); rest = rest.slice(mark[0].length)) rows.push({ state: mark[1] === '✓' ? 'done' : 'failed', text: mark[2] });
  const last = /^([✓✗]) (.+)$/.exec(rest);
  if (!last) return [];
  // udaną recenzję pokazuje już jej karta nad krokami
  if (!(rows.length && post.review && last[1] === '✓' && /^(review|recenzja|revisión)$/.test(last[2]))) rows.push({ state: last[1] === '✓' ? 'done' : 'failed', text: last[2] });
  return rows;
}

/**
 * Kroki sąsiednich wpisów trafiają do jednej karty: indeks pierwszego wpisu → indeks za ostatnim.
 * `breaks`: miejsca, w których stoi inna karta; to, co z niej wynika, ma zostać pod nią.
 */
export function stepCards(posts: Post[], breaks: Set<number>): Map<number, number> {
  const groups = new Map<number, number>();
  for (let start = 0; start < posts.length; start++) {
    if (!milestones(posts[start]).length) continue;
    let end = start + 1;
    // nowa recenzja zaczyna nową kartę
    while (end < posts.length && !breaks.has(end) && !posts[end].review && milestones(posts[end]).length) end++;
    groups.set(start, end);
    start = end - 1;
  }
  return groups;
}
