// Technologie projektu (stack.rs): logo w kolorze marki, wspólne dla panelu i schematu przepływu.
import rojo from './logos/rojo.svg';
import { invoke } from '@tauri-apps/api/core';
import { Fragment, useEffect, useState, type CSSProperties } from 'react';
import { t } from './i18n.ts';

export type Tech = { category: string; name: string; version: string | null };

// logotypy technologii (simple-icons); nazwa pliku to nazwa po stronie Rusta małymi literami
const ICONS = import.meta.glob('./logos/tech/*.svg', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const SLUGS: Record<string, string> = { 'Next.js': 'nextdotjs', 'Node.js': 'nodedotjs', Vue: 'vuedotjs', 'Tailwind CSS': 'tailwindcss', 'GitHub Actions': 'githubactions', SvelteKit: 'svelte', SolidStart: 'solid', 'React Router': 'reactrouter', 'Ruby on Rails': 'rubyonrails', 'Spring Boot': 'springboot', '.NET': 'dotnet', 'Three.js': 'threedotjs', MCP: 'modelcontextprotocol', 'discord.js': 'discord' };
// kolory marek z simple-icons; czarne i bardzo ciemne marki (Next.js, Rust, Bun, Express, Prisma, TanStack) dostają kolor tekstu. Playwright: z pamięci
const COLORS: Record<string, string> = {
  React: '#61dafb', Nuxt: '#00dc82', Electron: '#47848f', Vue: '#4fc08d', Svelte: '#ff3e00', Astro: '#bc52ee', Vite: '#9135ff', 'Tailwind CSS': '#06b6d4',
  Vitest: '#00ff74', Jest: '#c21325', Playwright: '#2ead33', ESLint: '#4b32c3', Tauri: '#24c8d8', TypeScript: '#3178c6', Python: '#3776ab', 'Node.js': '#5fa04e', Go: '#00add8',
  npm: '#cb3837', pnpm: '#f69220', Yarn: '#2c8ebb', Docker: '#6172ff', 'GitHub Actions': '#2088ff', Windows: '#0078d4', Git: '#f05032', Shopify: '#7ab55c', Stripe: '#7a73ff',
  // Angular, Django, Flutter, SolidStart i .NET: jaśniejsze niż w simple-icons, bo tam są prawie czarne
  SvelteKit: '#ff3e00', Angular: '#f0385b', SolidStart: '#5b96d6', Qwik: '#ac7ef4', 'React Router': '#e5565a', Hono: '#e36002', NestJS: '#e0234e', FastAPI: '#009688', Django: '#44b78b', Laravel: '#ff2d20', 'Ruby on Rails': '#e8262b',
  'Spring Boot': '#6db33f', '.NET': '#8a6cf0', Flutter: '#42a5f5', Swift: '#f05138', Kotlin: '#7f52ff', Ionic: '#3880ff', VitePress: '#5c73e7', Docusaurus: '#3ecc5f', Luau: '#00a2ff', 'discord.js': '#5865f2',
};
const slug = (name: string) => (name.startsWith('TanStack') ? 'tanstack' : SLUGS[name] ?? name.toLowerCase());

export function TechMark({ name, white }: { name: string; white?: boolean }) {
  const icon = ICONS[`./logos/tech/${slug(name)}.svg`];
  if (name === 'Rojo') return <img className="mark" src={rojo} alt="" />;
  // pingwin ma kilka kolorów, a maska zostawiłaby z niego jeden kształt
  if (name === 'Linux') return <img className="mark" src={icon} alt="" />;
  return icon ? <i className="mark" style={{ background: white ? '#fff' : COLORS[name] ?? 'var(--text)', maskImage: `url("${icon}")` }} /> : null;
}

/** Technologie projektu; czytane od nowa, gdy pliki projektu się zmienią albo okno wraca na pierwszy plan. */
export const useStack = (folder: string) => {
  const [stack, setStack] = useState<Tech[]>([]);
  useEffect(() => {
    let stale = false;
    const read = () => void invoke<Tech[]>('project_stack', { folder }).then((list) => !stale && setStack(list), () => {});
    read();
    window.addEventListener('focus', read);
    window.addEventListener('project-changed', read);
    return () => {
      stale = true;
      window.removeEventListener('focus', read);
      window.removeEventListener('project-changed', read);
    };
  }, [folder]);
  return stack;
};

export type UpdateItem = { name: string; from: string | null; to: string };

// Panel i okno ról tylko zlecają aktualizację; kroki i postęp pokazuje karta w czacie (Update.tsx).
const pending = new Map<string, UpdateItem[]>();
export const takePending = (folder: string) => {
  const items = pending.get(folder);
  pending.delete(folder);
  return items;
};
export function requestUpdate(folder: string, items: UpdateItem[]) {
  pending.set(folder, items);
  window.dispatchEvent(new CustomEvent('tech-update', { detail: { folder } }));
}
/** Karta zgłasza początek i koniec pracy, żeby panel wyszarzył przyciski i zdjął znaczki. */
export const reportRun = (folder: string, state: 'start' | 'end', names: string[], ok = false) =>
  window.dispatchEvent(new CustomEvent('tech-run', { detail: { folder, state, names, ok } }));
/** Skok wersji głównej (18 → 19) może zepsuć projekt, więc oznaczamy go osobno. */
export const isMajor = (from: string | null, to: string) => from !== null && parseInt(from) !== parseInt(to);

/** Lista technologii z wersjami i aktualizacjami: wspólna dla panelu i strony „Technologie”. */
export function useTech(folder: string) {
  const stack = useStack(folder);
  // nowsze wersje z rejestru npm: nazwa technologii → wersja; dochodzą po chwili, bo to sieć
  const [newer, setNewer] = useState<Record<string, string>>({});
  // nazwa technologii, którą właśnie aktualizujemy, albo „*” dla wielu naraz
  const [updating, setUpdating] = useState('');
  useEffect(() => {
    let stale = false;
    // koniec aktualizacji w poprzedniej rozmowie już tu nie dotrze
    setUpdating('');
    invoke<{ name: string; latest: string }[]>('project_updates', { folder })
      .then((list) => !stale && setNewer(Object.fromEntries(list.map((u) => [u.name, u.latest]))))
      .catch(() => {});
    const run = (e: Event) => {
      const d = (e as CustomEvent<{ folder: string; state: 'start' | 'end'; names: string[]; ok: boolean }>).detail;
      if (d.folder !== folder) return;
      setUpdating(d.state === 'start' ? (d.names.length === 1 ? d.names[0] : '*') : '');
      if (d.state === 'end' && d.ok) setNewer((old) => Object.fromEntries(Object.entries(old).filter(([name]) => !d.names.includes(name))));
    };
    window.addEventListener('tech-run', run);
    return () => {
      stale = true;
      window.removeEventListener('tech-run', run);
    };
  }, [folder]);
  const update = (names: string[]) =>
    requestUpdate(folder, names.filter((name) => newer[name]).map((name) => ({ name, from: stack.find((x) => x.name === name)?.version ?? null, to: newer[name] })));
  // po zadaniu program sam podnosi wersje, więc znaczek znika, gdy zainstalowana dogoniła rejestr
  const left = Object.fromEntries(Object.entries(newer).filter(([name, to]) => stack.find((x) => x.name === name)?.version !== to));
  return { stack, newer: left, outdated: Object.keys(left), updating, update };
}
export type TechState = ReturnType<typeof useTech>;

export const updateAllLabel = (count: number) => (count ? `${t('Update all', 'Zaktualizuj wszystko', 'Actualizar todo')} (${count})` : t('Everything is up to date', 'Wszystko jest aktualne', 'Todo está al día'));

/** Wiersze technologii; przycisk przy nowszej wersji aktualizuje ją, błąd pokazuje się pod wierszem. */
export function TechRows({ tech }: { tech: TechState }) {
  const { stack, newer, updating, update } = tech;
  return (
    <>
      {stack.map((x) => (
        <Fragment key={x.name}>
          <div className="mcp repo">
            <span className="open">
              <span className="service"><TechMark name={x.name} /></span>
              <span className="who">
                <b>{x.name}{x.version && <span className="version"> {x.version}</span>}</b>
                <small>{x.category}</small>
              </span>
            </span>
            {newer[x.name] && (
              <button type="button" className={updating === x.name || updating === '*' ? 'tag spinning' : 'tag'} aria-busy={updating === x.name || updating === '*'} disabled={!!updating} title={t('Update to the newest version. Changes package.json and the lockfile.', 'Zaktualizuj do najnowszej wersji. Zmienia package.json i lockfile.', 'Actualizar a la versión más nueva. Cambia package.json y el lockfile.')} onClick={() => update([x.name])}>
                {updating === x.name || updating === '*' ? t('Updating…', 'Aktualizuję…', 'Actualizando…') : `↑ ${newer[x.name]}`}
              </button>
            )}
          </div>
        </Fragment>
      ))}
    </>
  );
}

/** Strona „Technologie” w oknie ról. */
/** Technologie pogrupowane po kategorii, w kolejności pierwszego wystąpienia. */
export const techGroups = (stack: Tech[]) => [...new Set(stack.map((x) => x.category))].map((category) => ({ id: `tech-${category.toLowerCase().replace(/\W+/g, '-')}`, category, list: stack.filter((x) => x.category === category) }));

export function TechPage({ folder, close }: { folder: string; close: () => void }) {
  const found = useTech(folder);
  // okno zasłania czat, więc po zleceniu zamykamy je: karta z krokami pojawia się w rozmowie
  const tech = { ...found, update: (names: string[]) => (found.update(names), close()) };
  return (
    <div className="scroll tech-page">
      <div className="tech-head">
        <span>{tech.stack.length ? `${tech.stack.length} ${t('technologies detected in the project files', 'technologii wykrytych w plikach projektu', 'tecnologías detectadas en los archivos del proyecto')}` : t('No technologies detected in the project files.', 'Nie wykryto technologii w plikach projektu.', 'No se detectaron tecnologías en los archivos del proyecto.')}</span>
        {tech.outdated.length > 0 && (
          <button type="button" className={tech.updating === '*' ? 'primary spinning' : 'primary'} aria-busy={tech.updating === '*'} disabled={!!tech.updating} onClick={() => tech.update(tech.outdated)}>
            {tech.updating === '*' ? t('Updating…', 'Aktualizuję…', 'Actualizando…') : updateAllLabel(tech.outdated.length)}
          </button>
        )}
      </div>
      {techGroups(tech.stack).map((g) => (
        <section key={g.id} id={g.id}>
          <h3>{g.category}</h3>
          <div className="mcp-grid">
            {g.list.map((x) => (
              <div key={x.name} className="mcp-tile" style={{ '--brand': COLORS[x.name] ?? '#2a2a2e' } as CSSProperties}>
                <span className="art">
                  <TechMark name={x.name} white />
                  {tech.newer[x.name] && (
                    <button type="button" className={tech.updating === x.name || tech.updating === '*' ? 'tag spinning' : 'tag'} aria-busy={tech.updating === x.name || tech.updating === '*'} disabled={!!tech.updating} onClick={() => tech.update([x.name])}>
                      {tech.updating === x.name || tech.updating === '*' ? t('Updating…', 'Aktualizuję…', 'Actualizando…') : `↑ ${tech.newer[x.name]}`}
                    </button>
                  )}
                </span>
                <span className="text"><b>{x.name}</b>{x.version && <small>{x.version}</small>}</span>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

