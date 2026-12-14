import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collector, split } from './wire.ts';

test('długi tekst wraca w całości, także gdy części przychodzą nie po kolei', () => {
  const text = 'zażółć '.repeat(100);
  const parts = split(text, 64);
  const join = collector();
  const out = [...parts.keys()].reverse().map((i) => join({ id: 'a', i, n: parts.length, part: parts[i] }));
  assert.equal(out.at(-1), text);
  assert.ok(out.slice(0, -1).every((x) => x === undefined));
  assert.equal(join({ id: 'b', i: 5, n: 2, part: 'x' }), undefined, 'numer spoza zakresu odpada');
});
