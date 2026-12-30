import { t } from './i18n.ts';
import { isFailure } from './state/posts.ts';
import { SERVICES, type Service } from './state/services.ts';
import { type Post, RED } from './state/types.ts';

export type Milestone = { state: 'done' | 'failed' | 'wait' | 'warning'; text: string };

// Dawne komunikaty Git w zapisanych rozmowach opisują zakończoną decyzję.
function gitStep(text: string): CardStep | undefined {
  const old = /^(?:This task runs without its own branch: you have uncommitted changes|To zadanie idzie bez własnego brancha: masz niezacommitowane zmiany|Esta tarea va sin rama propia: tienes cambios sin commit) \((\d+)\)/.exec(text);
  if (old) return {
    state: 'warning',
    title: t('Task started on the current branch', 'Zadanie rozpoczęto na bieżącej gałęzi', 'Tarea iniciada en la rama actual'),
    detail: t('Uncommitted changes', 'Niezatwierdzone zmiany', 'Cambios sin confirmar') + ' (' + old[1] + ')',
  };
  if (/^(?:#\d+ · )?(?:git: |Could not merge |Nie udało się scalić |No se pudo fusionar |Unverified changes\. |Niesprawdzone zmiany\. |Cambios sin verificar\. |Looks like a password or key in|Wygląda na hasło lub klucz w|Parece que hay una contraseña o una clave en)/.test(text))
    return { state: 'failed', title: 'Git', detail: text };
  if (/^#\d+ · ✓ /.test(text)) return { state: 'done', title: 'Git', detail: text };
}

/** Krótki wpis Koordo jako kroki karty; pusta lista zostawia zwykłą wiadomość. */
export function milestones(post: Post): Milestone[] {
  if (post.author !== 'koordo' || post.retry || post.resume || post.asked || post.images || post.reply) return [];
  const git = gitStep(post.text);
  if (git) return [{ state: git.state, text: post.text }];
  if (post.text.includes('\n')) return [];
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

export type CardStep = { state: Milestone['state']; title: string; detail?: string; service?: Service; /** nazwy kluczy z .env, bez wartości */ keys?: string[] };

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const serviceIn = (name: string): Service | undefined => {
  const key = name.toLowerCase().replace(/^github actions$/, 'github').replace(/^21st\.dev$/, 'magic');
  return key in SERVICES ? key as Service : undefined;
};
const KEYS = /^(✓ )?Cloudflare: .*(\.env|with your keys|z Twoimi kluczami|con tus claves)/;
const PLAIN = /^✓ Cloudflare: (deployed|wdrożone|desplegado)$/;

/** Strona wdraża się dwa razy: z GitHuba bez kluczy, a potem stąd z nimi. Na karcie to jeden krok. */
function keysStep(text: string, after: Post[]): CardStep {
  const end = after.find((p) => KEYS.test(p.text));
  // starsze wpisy nie mówią, które to wdrożenie, więc liczy się drugie
  const plain = after.filter((p) => PLAIN.test(p.text)).length;
  const state = end ? (end.text.startsWith('✓') ? 'done' : 'failed') : plain > 1 ? 'done' : 'wait';
  return {
    state, title: 'Cloudflare', service: 'cloudflare', keys: /\(([^)]+)\)/.exec(text)?.[1].split(', ') ?? [],
    detail: state === 'done' ? t('Deployed with your .env keys', 'Wdrożone z kluczami z .env', 'Desplegado con tus claves de .env')
      : state === 'failed' ? t('The deployment with your .env keys failed', 'Wdrożenie z kluczami z .env nie wyszło', 'El despliegue con tus claves de .env falló')
      : plain ? t('Deployed, still waiting for your .env keys', 'Wdrożone, czeka jeszcze na klucze z .env', 'Desplegado, faltan tus claves de .env')
      : t('Waiting to deploy with your .env keys', 'Czeka na wdrożenie z kluczami z .env', 'A la espera de desplegar con tus claves de .env'),
  };
}

/** Wiersze karty: nazwa i krótki opis pod nią. `later`: wpisy pod kartą, bo tam może być koniec tego, na co karta czeka. */
export function cardSteps(posts: Post[], later: Post[] = []): CardStep[] {
  const steps: CardStep[] = [];
  let checks: CardStep | undefined;
  let keyed = false;
  posts.forEach((post, at) => {
    for (const { state, text } of milestones(post)) {
      const git = gitStep(text);
      if (git) {
        steps.push(git);
        continue;
      }
      if (state === 'wait') {
        keyed = true;
        steps.push(keysStep(text, [...posts.slice(at + 1), ...later]));
        continue;
      }
      // oba wdrożenia pokazuje już krok z kluczami
      if (keyed && (KEYS.test(post.text) || PLAIN.test(post.text))) continue;
      // same nazwy sprawdzeń mieszczą się w jednym wierszu
      if (state === 'done' && !/\s/.test(text)) {
        if (!checks) steps.push(checks = { state, title: t('Checks passed', 'Sprawdzenia przeszły', 'Comprobaciones superadas'), detail: text });
        else checks.detail += ` · ${text}`;
        continue;
      }
      const parts = /^([^:·]{1,40}?)(?:: | · )(.+)$/.exec(text);
      steps.push(parts ? { state, title: capital(parts[1]), detail: capital(parts[2]), service: serviceIn(parts[1]) } : { state, title: capital(text) });
    }
  });
  return steps;
}
