import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setLang } from './i18n.ts';
import { finder } from './mentions.ts';
import { SERVICES, serverTitle, type Service } from './state.ts';

test('technologia dostaje logo w dokładnej pisowni, a dwuznaczna tylko przy zmianie wersji', () => {
  const { split } = finder({ agents: [], projects: [] });
  const tech = (text: string) => split(text).filter((p) => p.hit?.kind === 'tech').map((p) => p.hit!.key);
  assert.deepEqual(tech('✓ Aktualizacja: TypeScript 7.0.2 → 7.1.2, Tailwind CSS ? → 4.2.0, Next.js 16.0.0 → 17.0.0'), ['TypeScript', 'Tailwind CSS', 'Next.js']);
  assert.deepEqual(tech('listę zadań w React, Vite i TypeScript, z Tailwind'), ['React', 'Vite', 'TypeScript', 'Tailwind CSS']);
  assert.deepEqual(tech('Go 1.25'), []);
  assert.deepEqual(tech('Runtime: Go 1.25 → 1.26'), ['Go']);
  assert.deepEqual(tech('Jest gotowe. We react to rust, see React.memo, vite.config.ts i src/React'), []);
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

test('każda integracja i MCP dostaje w czacie swoją ikonę', () => {
  const { split } = finder({ agents: [], projects: [] });
  const keys = (text: string) => split(text).filter((p) => p.hit).map((p) => p.hit!.key);
  for (const service of Object.keys(SERVICES) as Service[]) {
    const title = serverTitle({ name: service, target: '' });
    assert.deepEqual(keys(`mamy ${title}, działa`), [service === 'magic' ? '21st.dev' : service], title);
  }
  assert.deepEqual(keys('google cloud, shadcn, polyhaven, meshy, rojo i Playwright'), ['gcloud', 'shadcn', 'polyhaven', 'meshy', 'rojo', 'Playwright']);
  assert.deepEqual(split('Poly Haven')[0].text, 'Poly Haven');
  assert.deepEqual(keys('Amplify, to amplify'), ['amplify']);
  assert.deepEqual(keys('Cursor, a w CSS cursor: pointer'), ['cursor cli']);
});

test('hiszpańskie „rojo” to kolor, a „Rojo” to program', () => {
  const { split } = finder({ agents: [], projects: [] });
  setLang('es');
  try {
    assert.deepEqual(split('el botón rojo abre Rojo').filter((p) => p.hit).map((p) => p.text), ['Rojo']);
  } finally {
    setLang('en');
  }
});

test('✓ i ✗ dostają kolor wyniku', () => {
  const { split } = finder({ agents: [], projects: [] });
  const signs = split('✓ test ✗ build ✓ recenzja').filter((p) => p.hit?.kind === 'sign').map((p) => p.hit!.key);
  assert.deepEqual(signs, ['ok', 'fail', 'ok']);
});
