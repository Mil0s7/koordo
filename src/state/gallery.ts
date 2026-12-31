import { fromMarkdown } from 'mdast-util-from-markdown';
import { ME, type Post, type Project } from './types.ts';
import { mainOf } from './folders.ts';

export type ProjectImage = { folder: string; path: string; alt: string; post: Post };

const cache = new WeakMap<Post, { path: string; alt: string }[]>();

function imagesOf(post: Post) {
  const saved = cache.get(post);
  if (saved) return saved;
  const images = (post.images ?? []).filter(path => /[\\/]obrazy[\\/][^\\/]+\.(png|jpe?g|gif|webp)$/i.test(path))
    .map(path => ({ path, alt: '' }));
  const prose = post.steps?.filter(step => step.startsWith('\n')) ?? [];
  for (const text of [...prose, post.text]) {
    if (!text.includes('![')) continue;
    const tree = fromMarkdown(text);
    const definitions = new Map<string, string>();
    const refs: { alt: string; url?: string; identifier?: string }[] = [];
    function collect(nodes: typeof tree.children) {
      for (const node of nodes) {
        if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier, node.url);
        if (node.type === 'image' || node.type === 'imageReference') refs.push({ ...node, alt: node.alt ?? '' });
        if ('children' in node) collect(node.children);
      }
    }
    collect(tree.children);
    for (const ref of refs) {
      let path = ref.url ?? definitions.get(ref.identifier ?? '') ?? '';
      try { path = decodeURIComponent(path); } catch { /* literal % in a filename */ }
      path = path.replace(/\\/g, '/').replace(/^(\.\/)+/, '');
      if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(path) || !/\.(png|jpe?g|gif|webp)$/i.test(path)) continue;
      images.push({ path, alt: ref.alt });
    }
  }
  cache.set(post, images);
  return images;
}

// Each worktree can have a different file under the same relative path.
export function projectImages(chats: Project[], folder: string): ProjectImage[] {
  const rows: ProjectImage[] = [];
  for (const chat of chats) {
    if (mainOf(chat.config.folder) !== mainOf(folder)) continue;
    for (let i = chat.posts.length - 1; i >= 0; i--) {
      const post = chat.posts[i];
      if (post.author === ME || post.author === 'koordo') continue;
      for (const image of imagesOf(post)) rows.push({ ...image, post, folder: chat.config.folder });
    }
  }
  const seen = new Set<string>();
  return rows.sort((a, b) => (b.post.created ?? 0) - (a.post.created ?? 0)).filter(row => {
    const key = row.folder + '\0' + row.path;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
