import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SERVICES, type Service } from './state/services.ts';
import { FEATURES, FRAMEWORKS, KINDS, STARTERS, TECHNOLOGIES, scaffoldOf, startersOf, NEEDS, starterBrief } from './state/starters.ts';
import { advisorPrompt, answerOf } from './state/advisor.ts';
import { EXAMPLES, EXAMPLES_OF, TECH_NOTES, sketchOf } from './state/starterInfo.ts';

test('każdy starter ma nazwę, opis w trzech językach, unikalne id i chipy', () => {
  const ids = new Set<string>();
  for (const starter of STARTERS) {
    assert.ok(!ids.has(starter.id), starter.id);
    ids.add(starter.id);
    assert.ok(starter.name);
    assert.equal(starter.blurb.length, 3);
    assert.ok(starter.chips.length > 0 && starter.chips.every((chip) => chip.trim()));
  }
});

test('starter ma najwyżej jedną bazę i jeden hosting, a usługi się nie powtarzają', () => {
  const databases: Service[] = ['supabase', 'neon', 'firebase'];
  // bez Cloudflare: przy innym hostingu daje samo Turnstile
  const hosts: Service[] = ['vercel', 'netlify', 'railway', 'amplify'];
  for (const { id, integrations } of STARTERS) {
    for (const group of [databases, hosts]) assert.ok(integrations.filter((k) => group.includes(k)).length <= 1, id);
    assert.equal(new Set(integrations).size, integrations.length, id);
  }
});

test('każda integracja, kategoria i framework ma swój starter', () => {
  const used = new Set(STARTERS.flatMap((s) => s.integrations));
  // Context7 jest domyślny, a Instagram łączy konto dopiero w istniejącym projekcie.
  // ComfyUI wymaga mocnej karty graficznej i dziesiątek GB na modele, więc żaden starter go nie zakłada.
  const outsideStarters: Service[] = ['context7', 'instagram', 'meta', 'comfyui'];
  for (const k of Object.keys(SERVICES) as Service[]) assert.equal(used.has(k), !outsideStarters.includes(k), k);
  for (const kind of Object.keys(KINDS)) assert.ok(STARTERS.some((s) => s.kind === kind), kind);
  for (const name of FRAMEWORKS) assert.ok(STARTERS.some((s) => s.chips.includes(name)), name);
});

test('funkcje mają nazwę i wyjaśnienie, a obiecują tylko to, co dają integracje startera', () => {
  for (const [key, texts] of Object.entries(FEATURES)) for (const text of texts) assert.equal(text.split(': ').length, 2, key);
  for (const { id, features, integrations } of STARTERS) {
    assert.equal(new Set(features).size, 4, id);
    for (const [key, service] of Object.entries(NEEDS)) if (features.includes(key as keyof typeof FEATURES)) assert.ok(integrations.includes(service), `${id}: ${key}`);
  }
});

test('każdy starter ma kreator, który zna zaplecze, albo świadomie zaczyna od pustego folderu', () => {
  const rust = readFileSync(new URL('../src-tauri/src/commands/starters.rs', import.meta.url), 'utf8');
  const known = new Set([...rust.matchAll(/^ {8}"([\w-]+)" => &\[/gm)].map((found) => found[1]));
  const used = new Set(STARTERS.map(scaffoldOf));
  for (const scaffold of used) if (scaffold) assert.ok(known.has(scaffold), scaffold);
  for (const scaffold of known) assert.ok(used.has(scaffold), `nieużywany: ${scaffold}`);
  const empty = STARTERS.filter((s) => !scaffoldOf(s)).map((s) => s.id).sort();
  assert.deepEqual(empty, ['discord-bot', 'go-neon', 'kotlin-firebase', 'mcp-cloudflare', 'roblox', 'roblox-3d', 'roblox-gui', 'swift-firebase', 'vitepress-docs']);
});

test('strona każdego startera ma trzy przykłady, a każdy framework opis', () => {
  assert.deepEqual(Object.keys(EXAMPLES_OF).sort(), STARTERS.map((s) => s.id).sort());
  for (const [id, keys] of Object.entries(EXAMPLES_OF)) assert.equal(new Set(keys.map(sketchOf)).size, 3, id);
  for (const text of Object.values(EXAMPLES).flat()) assert.equal(text.split(': ').length, 2, text);
  assert.deepEqual((Object.keys(EXAMPLES) as (keyof typeof EXAMPLES)[]).filter((key) => !sketchOf(key)), []);
  assert.deepEqual(FRAMEWORKS.filter((name) => !TECH_NOTES[name]), []);
});

test('filtr technologii daje dokładnie startery z tą usługą', () => {
  for (const service of TECHNOLOGIES) assert.deepEqual(startersOf(service), STARTERS.filter((s) => s.integrations.includes(service)), service);
});

test('doradca dostaje listę raz, a po zmianie AI także dotychczasową rozmowę', () => {
  const first = advisorPrompt('sklep', []);
  assert.ok(STARTERS.every((s) => first.includes(s.id + ' | ')) && !first.includes('Conversation so far'));
  assert.ok(advisorPrompt('dalej', [{ me: true, text: 'sklep' }, { error: true, text: 'awaria' }]).includes('User: sklep\n\nUser: dalej'));
  assert.equal(advisorPrompt('dalej'), 'dalej');
  assert.deepEqual(answerOf([{ me: true, text: 'a' }, { text: 'b' }], 'c\n```koordo\n{}\n```'), [{ me: true, text: 'a' }, { text: 'b\n\nc' }]);
});

test('zlecenie mówi tylko o usługach, które ktoś naprawdę wybrał', () => {
  const starter = STARTERS.find((s) => s.id === 'nextjs-supabase')!;
  const whole = starterBrief(starter);
  assert.ok(whole.startsWith('Next.js + Supabase: ') && whole.includes('Turnstile'));
  assert.equal(starterBrief(starter, starter.integrations), whole);
  const [head, ...rest] = starterBrief(starter, ['vercel', 'resend', 'github', 'magic']).split('\n\n');
  assert.ok(head.startsWith('Next.js: '), head);
  assert.ok(rest.includes('Stack: Next.js, Resend, Vercel, 21st.dev'), rest.join('|'));
  const list = rest.find((part) => part.includes('\n- '))!;
  assert.equal(list.split('\n- ').length - 1, 2, list);
  assert.ok(rest.at(-1)!.includes('Supabase, Cloudflare'), rest.at(-1));
});
