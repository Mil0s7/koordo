// Co w tekście wiadomości dostaje kolor lub ikonę: @agent, ścieżka projektu, nazwa programu, ✓ i ✗.
import { lang } from './i18n.ts';
import type { Logo } from './state.ts';

/** Jak wygląda agent w czacie; `gone`: nie ma go już w zespole, więc nie da się do niego napisać. */
export type Look = { name: string; color: string; tool?: Logo; gone?: boolean };
export type Known = { agents: Look[]; projects: { folder: string; color: string }[] };
export type Hit = { kind: 'agent' | 'project' | 'program' | 'tech' | 'sign'; key: string };
type Node = { type: string; value?: string; children?: Node[]; data?: object };

const PROGRAMS = ['claude', 'chatgpt', 'codex', 'opencode', 'antigravity', 'qwen code', 'cursor cli', 'ollama', 'llama.cpp', 'supabase', 'railway', 'vercel', 'netlify', 'cloudflare', 'github', 'gitlab', 'instagram', 'meta', 'figma', 'sentry', 'resend', 'shopify', 'stripe', 'neon', '21st.dev', 'context7', 'firebase', 'blender', 'roblox', 'rojo', 'forgegui', 'higgsfield', 'comfyui', 'koordo'];

/** Pisownia z tekstu → klucz ikony, gdy się różnią. Że żadnej integracji nie brakuje, pilnuje mentions.test.ts. */
const SPELLINGS: Record<string, string> = { 'google cloud': 'gcloud', gcloud: 'gcloud', 'aws amplify': 'amplify', amplify: 'amplify', 'shadcn/ui': 'shadcn', shadcn: 'shadcn', 'poly haven': 'polyhaven', polyhaven: 'polyhaven', 'meshy ai': 'meshy', meshy: 'meshy', cursor: 'cursor cli' };

/** Małą literą to zwykłe słowo: kursor, angielskie „wzmacniać”, a po hiszpańsku kolor czerwony. */
const isWord = (text: string) => text === 'cursor' || text === 'amplify' || (text === 'rojo' && lang === 'es');

/** Technologie z logo (Tech.tsx), tylko w dokładnej pisowni. Bez Go, Jest i Express, bo zaczynają zwykłe zdania. */
const TECHS = ['React', 'Vite', 'TypeScript', 'Next.js', 'Node.js', 'Vue', 'Nuxt', 'Svelte', 'Astro', 'Electron', 'Tauri', 'Tailwind CSS', 'Vitest', 'ESLint', 'Prisma', 'TanStack', 'Python', 'Rust', 'Docker', 'Git', 'npm', 'pnpm', 'Yarn', 'Bun'];
const TECH_NAMES = new Map([...TECHS.map((name) => [name, name] as const), ['Tailwind', 'Tailwind CSS']]);

// „Go 1.25 → 1.26” w linii o aktualizacji: tu logo dostaje każda technologia
const TECH = '(?<=[:,] )[^\\s:,@→]+(?: [^\\s:,@→]+){0,2}?(?= \\S+ → \\S)';

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const plain = (text: string) => text.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

export function finder(known: Known) {
  const hits = new Map<string, Hit>();
  const names = new Map<string, Hit>(); // sama nazwa projektu liczy się tylko w `kodzie`, bo bywa zwykłym słowem
  for (const name of PROGRAMS) hits.set(name, { kind: 'program', key: name });
  for (const [name, key] of Object.entries(SPELLINGS)) hits.set(name, { kind: 'program', key });
  for (const [name, key] of TECH_NAMES) hits.set(name.toLowerCase(), { kind: 'tech', key });
  hits.set('playwright', { kind: 'tech', key: 'Playwright' });
  // wynik sprawdzenia: zielony albo czerwony
  hits.set('✓', { kind: 'sign', key: 'ok' });
  hits.set('✗', { kind: 'sign', key: 'fail' });
  for (const a of known.agents) {
    hits.set(plain(`@${a.name}`), { kind: 'agent', key: a.name });
    // „Claude 2” to agent także bez @; inaczej pasował sam program „Claude”
    if (/ \d+$/.test(a.name)) hits.set(plain(a.name), { kind: 'agent', key: a.name });
  }
  for (const { folder } of known.projects) {
    const parts = plain(folder).split('/');
    if (parts.length < 2) continue;
    const hit: Hit = { kind: 'project', key: folder };
    hits.set(parts.join('/'), hit);
    hits.set(parts.slice(-2).join('/'), hit);
    names.set(parts.at(-1)!, hit);
  }
  // najdłuższe najpierw, żeby „@Claude 2” nie skończyło się na „@Claude”
  const any = [...hits.keys()].sort((a, b) => b.length - a.length).map((k) => k.split('/').map(escape).join('[\\\\/]'));
  // nie w środku słowa, nazwy pliku ani adresu
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_@.\\\\/-])(?:${any.join('|')}|${TECH})(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}])`, 'giu');

  const split = (text: string): { text: string; hit?: Hit }[] => {
    const out: { text: string; hit?: Hit }[] = [];
    let end = 0;
    for (const m of text.matchAll(pattern)) {
      const hit = hits.get(plain(m[0]));
      if (isWord(m[0]) || (hit?.kind === 'tech' && hit.key !== 'Playwright' && !TECH_NAMES.has(m[0]))) continue;
      if (m.index > end) out.push({ text: text.slice(end, m.index) });
      out.push({ text: m[0], hit: hit ?? { kind: 'tech', key: m[0] } });
      end = m.index + m[0].length;
    }
    if (end < text.length) out.push({ text: text.slice(end) });
    return out;
  };
  const code = (text: string): Hit | undefined => {
    const hit = hits.get(plain(text));
    return hit?.kind === 'project' ? hit : names.get(plain(text));
  };
  return { split, code };
}

const wrap = (hit: Hit, child: Node): Node => ({
  type: 'mention',
  data: { hName: 'span', hProperties: { 'data-kind': hit.kind, 'data-key': hit.key } },
  children: [child],
});

/** Wtyczka remark: owija trafienia w <span data-kind data-key>. Odnośników i bloków kodu nie rusza. */
export function mentions(known: Known) {
  const find = finder(known);
  const walk = (node: Node) => {
    if (!node.children || node.type === 'link' || node.type === 'linkReference') return;
    node.children = node.children.flatMap((child): Node | Node[] => {
      if (child.type === 'text') {
        return find.split(child.value!).map((p) => (p.hit ? wrap(p.hit, { type: 'text', value: p.text }) : { type: 'text', value: p.text }));
      }
      if (child.type === 'inlineCode') {
        const hit = find.code(child.value!);
        return hit ? wrap(hit, child) : child;
      }
      walk(child);
      return child;
    });
  };
  return () => (tree: unknown) => walk(tree as Node);
}
