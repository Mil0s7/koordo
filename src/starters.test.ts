import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SERVICES, type Service } from './state/services.ts';
import { STARTERS, repoOf } from './state/starters.ts';

test('każdy starter ma trzy języki nazwy i opisu, unikalne id i chipy', () => {
  const ids = new Set<string>();
  for (const starter of STARTERS) {
    assert.ok(!ids.has(starter.id), starter.id);
    ids.add(starter.id);
    assert.equal(starter.name.length, 3);
    assert.equal(starter.blurb.length, 3);
    assert.ok(starter.chips.length > 0 && starter.chips.every((chip) => chip.trim()));
  }
});

test('sześć starterów pokrywa cały katalog usług', () => {
  const used = new Set<Service>();
  for (const starter of STARTERS.filter((s) => s.id !== 'showcase')) for (const k of starter.integrations) used.add(k);
  for (const k of Object.keys(SERVICES) as Service[]) assert.ok(used.has(k), k);
});

test("showcase ma wszystko, a adresy template'ów są poprawne", () => {
  const showcase = STARTERS.find((s) => s.id === 'showcase');
  assert.ok(showcase);
  for (const k of Object.keys(SERVICES) as Service[]) assert.ok(showcase!.integrations.includes(k), k);
  for (const s of STARTERS) assert.equal(repoOf(s.id), `koordo-starter-${s.id}`);
});