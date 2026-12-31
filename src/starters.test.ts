import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SERVICES, type Service } from './state/services.ts';
import { FEATURES, FRAMEWORKS, KINDS, STARTERS, scaffoldOf, startersOf } from './state/starters.ts';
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
  // Context7 jest w każdym projekcie, więc startery go nie wymieniają
  for (const k of Object.keys(SERVICES) as Service[]) assert.equal(used.has(k), k !== 'context7', k);
  for (const kind of Object.keys(KINDS)) assert.ok(STARTERS.some((s) => s.kind === kind), kind);
  for (const name of FRAMEWORKS) assert.ok(STARTERS.some((s) => s.chips.includes(name)), name);
});

test('funkcje mają nazwę i wyjaśnienie, a obiecują tylko to, co dają integracje startera', () => {
  for (const [key, texts] of Object.entries(FEATURES)) for (const text of texts) assert.equal(text.split(': ').length, 2, key);
  const needs = { mail: 'resend', contact: 'resend', confirm: 'resend', ordermail: 'resend', errors: 'sentry', turnstile: 'cloudflare', cfpages: 'cloudflare', vercel: 'vercel', netlify: 'netlify', railway: 'railway', subs: 'stripe', checkout: 'stripe', credits: 'stripe', mobilepay: 'stripe', rls: 'supabase', drizzle: 'neon', prisma: 'neon', pgdata: 'neon', sync: 'supabase', firestore: 'firebase', figma: 'figma', ui: 'shadcn', meshy: 'meshy', blender: 'blender', aigraphics: 'higgsfield' } satisfies Partial<Record<keyof typeof FEATURES, Service>>;
  for (const { id, features, integrations } of STARTERS) {
    assert.equal(new Set(features).size, 4, id);
    for (const [key, service] of Object.entries(needs)) if (features.includes(key as keyof typeof FEATURES)) assert.ok(integrations.includes(service), `${id}: ${key}`);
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
