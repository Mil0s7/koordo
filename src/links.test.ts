import { deepEqual } from 'node:assert/strict';
import { test } from 'node:test';
import { splitLinks } from './links.ts';

test('adresy w logach są odcięte od tekstu i znaków przestankowych', () => {
  deepEqual(splitLinks('- Local: http://localhost:3000\n(see https://nextjs.org/docs/a?b=1#c).'), ['- Local: ', 'http://localhost:3000', '\n(see ', 'https://nextjs.org/docs/a?b=1#c', ').']);
  deepEqual(splitLinks('GET /v1/models 404'), ['GET /v1/models 404']);
});
