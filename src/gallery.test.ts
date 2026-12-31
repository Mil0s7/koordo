import test from 'node:test';
import assert from 'node:assert/strict';
import { projectImages } from './state/gallery.ts';
import { ME, type Project, type Post } from './state/types.ts';

const post = (text: string, created = 1): Post => ({ text, created, author: 'Maja', time: '10:00', color: '#bbb' });
const chat = (folder: string, posts: Post[]) => ({ config: { folder }, posts }) as Project;

test('gallery parses inline images, captions, references and agent prose, skipping code and web links', () => {
  const p = post('![Kot](<./kot (1).png> "kot") ![Pies][dog] ![logo](https://site/logo.png) ![](//site/a.jpg) \x60![code](code.gif)\x60\n\n[dog]: pies%20pies.JPEG');
  p.steps = ['\n![Szkic](draft.webp)', '![shell](terminal.jpg)'];
  const rows = projectImages([chat('/app', [p])], '/app');
  assert.deepEqual(rows.map(row => row.path), ['draft.webp', 'kot (1).png', 'pies pies.JPEG']);
  assert.equal(rows.find(row => row.path.endsWith('.png'))?.alt, 'Kot');
});

test('all worktrees are included and the most recent reference wins only within the same chat', () => {
  const dir = '/app/.koordo/chats/2';
  const latest = post('![Gotowe](./logo.png)', 3);
  const rows = projectImages([
    chat('/app', [post('![Wersja 1](logo.png)'), latest]),
    chat(dir, [post('![Wersja 2](logo.png)', 2)]),
    chat('/app2', [post('![Inny projekt](other.png)', 4)]),
  ], dir);
  assert.deepEqual(rows.map(row => row.folder), ['/app', dir]);
  assert.equal(rows[0].post, latest);
});

test('the gallery excludes user uploads, system messages, plain links and unsupported files', () => {
  const upload = { ...post('![Moje](own.png)'), author: ME, images: ['/app/.koordo/obrazy/123.png'] };
  const system = { ...post('![System](internal.png)'), author: 'koordo' };
  const other = post('[link](image.jpg) ![](code.svg) ![](data:image/png;base64,abc)');
  assert.deepEqual(projectImages([chat('/app', [upload, system, other])], '/app'), []);
});
