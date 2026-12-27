import assert from 'node:assert/strict';
import { test } from 'node:test';
import { finder } from './mentions.ts';

test('technologia dostaje logo tylko przy zmianie wersji', () => {
  const { split } = finder({ agents: [], projects: [] });
  const tech = (text: string) => split(text).filter((p) => p.hit?.kind === 'tech').map((p) => p.hit!.key);
  assert.deepEqual(tech('✓ Aktualizacja: TypeScript 7.0.2 → 7.1.2, Tailwind CSS ? → 4.2.0, Next.js 16.0.0 → 17.0.0'), ['TypeScript', 'Tailwind CSS', 'Next.js']);
  assert.deepEqual(tech('Plan: Go i React, potem Vite 8'), []);
  assert.equal(split('Wersja: Claude 4 → 5')[1].hit?.kind, 'program');
});

test('agenta oznacza „@” albo numer, sama nazwa to marka', () => {
  const { split } = finder({ agents: [{ name: 'Claude', color: '' }, { name: 'ChatGPT 2', color: '' }], projects: [] });
  const kinds = (text: string) => split(text).filter((p) => p.hit).map((p) => p.hit!.kind);
  assert.deepEqual(kinds('Claude, ChatGPT i Stripe'), ['program', 'program', 'program']);
  assert.deepEqual(kinds('@Claude i ChatGPT 2'), ['agent', 'agent']);
});

test('Figma, Firebase i Neon w odpowiedzi dostają ikony', () => {
  const { split } = finder({ agents: [], projects: [] });
  const keys = split('Figma, Firebase i Neon są w pasku logo').filter((p) => p.hit).map((p) => p.hit!.key);
  assert.deepEqual(keys, ['figma', 'firebase', 'neon']);
  assert.deepEqual(split('otwórz Blender i Roblox Studio').filter((p) => p.hit).map((p) => p.hit!.key), ['blender', 'roblox']);
  assert.deepEqual(split('komponenty 21st.dev. Adres https://21st.dev/mcp').filter((p) => p.hit).map((p) => p.hit!.key), ['21st.dev']);
});

test('✓ i ✗ dostają kolor wyniku', () => {
  const { split } = finder({ agents: [], projects: [] });
  const signs = split('✓ test ✗ build ✓ recenzja').filter((p) => p.hit?.kind === 'sign').map((p) => p.hit!.key);
  assert.deepEqual(signs, ['ok', 'fail', 'ok']);
});
