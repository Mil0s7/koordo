import { roleLabel } from './team.ts';
import { type Project, RED } from './types.ts';

/** Część opisu wydania w danym języku: angielski stoi na wierzchu, pozostałe w `<details>`. Bez listy zmian: ''. */
export function notesFor(body: string, lang: 'en' | 'pl' | 'es'): string {
  const summary = { en: '', pl: 'Polski', es: 'Español' }[lang];
  // nazwa języka bywa w <b> albo bez; blok w języku programu nie musi mieć nagłówka, bo nagłówek dodaje okno
  const own = summary && new RegExp(`<summary>(?:<b>)?${summary}(?:</b>)?</summary>([\\s\\S]*?)</details>`).exec(body)?.[1]?.trim();
  if (own) return own;
  const notes = body.split('<details>')[0].split(/^---\s*$/m)[0].trim();
  return /^#{2,3} /m.test(notes) ? notes : '';
}

/** Bez ścieżek, maili i kluczy; ścieżka projektu osobno, bo może mieć spacje. Resztę użytkownik widzi przed wysłaniem. */
const scrub = (text: string, folder = ''): string =>
  (folder ? text.replaceAll(folder, '<project>').replaceAll(folder.replace(/\\/g, '/'), '<project>') : text)
    .replace(/\b[A-Za-z]:[\\/][^\r\n"'`<>|]*|\/(?:Users|home)\/[^\r\n"'`]*/g, '<path>')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '<email>')
    .replace(/[\w-]{24,}/g, '<key>');

/** Informacje do zgłoszenia problemu: po angielsku, bo trafiają na GitHuba. Bez rozmowy i nazwy projektu. */
export function problemReport(project: Project | undefined, version: string, system: string): string {
  const agents = project?.config.agents.map((a) => `- ${roleLabel(a.role)}: ${a.tool} ${a.model}`.trimEnd()) ?? [];
  const errors = project?.posts.filter((p) => p.author === 'koordo' && p.color === RED).slice(-3).map((p) => `- ${scrub(p.text, project.config.folder).slice(0, 500)}`) ?? [];
  return [`Koordo ${version}`, system, ...(agents.length ? ['', 'Agents:', ...agents] : []), ...(errors.length ? ['', 'Last errors:', ...errors] : [])].join('\n');
}

/** GitHub odrzuca zbyt długie adresy, więc koniec długiego zgłoszenia odpada. */
export function issueUrl(title: string, body: string): string {
  const start = `https://github.com/Mil0s7/koordo/issues/new?title=${encodeURIComponent([...title.trim().split('\n')[0]].slice(0, 80).join(''))}&body=`;
  let chars = [...body];
  while (start.length + encodeURIComponent(chars.join('')).length > 7000) chars = chars.slice(0, Math.floor(chars.length * 0.9));
  return start + encodeURIComponent(chars.join(''));
}
