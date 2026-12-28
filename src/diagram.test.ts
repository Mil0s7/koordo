import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draw } from './diagram.ts';

const svg = async (source: string) => decodeURIComponent((await draw(source, 'dark')).split(',')[1]);

test('diagram Mermaid staje się obrazkiem o własnym rozmiarze', async () => {
  for (const source of ['graph TD\n  A[Zażółć] --> B', 'sequenceDiagram\n  Ola->>Jan: Cześć', 'erDiagram\n  USER ||--o{ ORDER : has']) {
    const image = await svg(source);
    assert.match(image, /^<svg width="[\d.]+" height="[\d.]+"/, source);
    assert.equal(image.match(/<svg[^>]*>/)![0].match(/ width=/g)!.length, 1);
  }
  assert.match(await svg('graph TD\n  A[Zażółć] --> B'), /Zażółć/);
});

test('zły Mermaid daje błąd, więc w czacie zostaje kod', async () => {
  await assert.rejects(draw('graph TD\n  A[niedokończ', 'dark'));
  await assert.rejects(draw('to nie jest diagram', 'dark'));
});
