import { deepEqual, equal } from 'node:assert/strict';
import { test } from 'node:test';
import { pastedPaths, withPaths } from './chatPaths.ts';
import { mentionedFolders } from './state/posts.ts';

test('Windows paths survive paste and send, including spaces and Explorer quotes', () => {
  const paths = pastedPaths('C:\\projekt\\mysl\r\n"D:\\my project"\r\n');
  deepEqual(paths, ['C:\\projekt\\mysl', 'D:\\my project']);
  equal(withPaths('', paths), 'C:\\projekt\\mysl "D:\\my project"');
  deepEqual(mentionedFolders([], withPaths('@Claude check', paths)), paths);
});

test('leave ordinary clipboard content intact', () => {
  for (const text of ['https://koordo.dev', 'check C:\\project', 'C:\\project\ncheck this', '']) {
    deepEqual(pastedPaths(text), []);
  }
});
