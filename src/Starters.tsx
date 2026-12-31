// Galeria starterów w układzie okna ustawień: kategorie po lewej, a karta to panel z ikonami frameworka i wszystkich integracji, a pod nim nazwa, opis i funkcje.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { t } from './i18n.ts';
import { Layer } from './layers.ts';
import { BRAND, Mark, ServiceIcon } from './Mark.tsx';
import { TechMark } from './Tech.tsx';
import { TITLES_OF_SERVICES } from './state/services.ts';
import { EXAMPLES, EXAMPLES_OF, SERVICE_NOTES, TECH_NOTES, sketchOf, type Sketch } from './state/starterInfo.ts';
import { FEATURES, FRAMEWORKS, KINDS, frameworksOf, scaffoldOf, startersOf, type Kind, type Starter } from './state/starters.ts';

const ICONS: Record<Kind, ReactNode> = {
  web: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M7 6.5h.01" /></>,
  business: <><rect x="3" y="6" width="18" height="13" rx="2" /><path d="M3 10.5h18M7 15h4" /></>,
  ai: <path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z" />,
  site: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" /></>,
  api: <path d="M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14" />,
  mobile: <><rect x="7" y="3" width="10" height="18" rx="2" /><path d="M11 18h2" /></>,
  desktop: <><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></>,
  game: <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9" />,
};

/** Zlecenie, które po założeniu projektu czeka niewysłane w polu wiadomości: kreator daje sam framework, a resztę karty dobudowują agenci. */
export const starterBrief = (starter: Starter) => [
  `${starter.name}: ${t(...starter.blurb)}`,
  scaffoldOf(starter)
    ? t('The project skeleton is already in the folder. Build on it, do not create it again.', 'Szkielet projektu jest już w folderze. Rozbuduj go, nie zakładaj od nowa.', 'El esqueleto del proyecto ya está en la carpeta. Amplíalo, no lo crees de nuevo.')
    : t('The folder is empty: start by setting up the project.', 'Folder jest pusty: zacznij od założenia projektu.', 'La carpeta está vacía: empieza por crear el proyecto.'),
  `Stack: ${starter.chips.join(', ')}`,
  `${t('Add', 'Dodaj', 'Añade')}:\n${starter.features.map((key) => `- ${t(...FEATURES[key])}`).join('\n')}`,
].join('\n\n');

const Marks = ({ starter }: { starter: Starter }) => (
  <span className="marks" style={{ '--brand': BRAND[starter.integrations[0]] } as CSSProperties}>
    <span className="watermark"><Mark service={starter.integrations[0]} white /></span>
    {frameworksOf(starter).map((name) => <span className="icon tech" key={name}><TechMark name={name} /></span>)}
    {starter.integrations.map((service) => <ServiceIcon key={service} service={service} />)}
  </span>
);

/** Tekst „nazwa: opis” z wyróżnioną nazwą. */
const Labelled = ({ text }: { text: string }) => {
  const [label, rest] = text.split(': ');
  return <span><i>{label}</i> <span>{rest}</span></span>;
};

// prostokąty [x, y, szerokość, wysokość, krycie, zaokrąglenie] na polu 160×84; krycie 1 to kolor startera
type Box = [number, number, number, number, number, number?];
const cells = (cols: number, rows: number, x: number, y: number, w: number, h: number, gap: number, strong: number[]): Box[] =>
  Array.from({ length: cols * rows }, (_, i) => [x + (i % cols) * (w + gap), y + Math.floor(i / cols) * (h + gap), w, h, strong.includes(i) ? 1 : 0.18]);
const BOXES: Record<Sketch, Box[]> = {
  calendar: [[14, 12, 40, 6, 0.5], ...cells(7, 4, 14, 25, 16, 10, 3.3, [3, 9, 10, 18, 26])],
  board: [[14, 12, 40, 72, 0.1], [60, 12, 40, 72, 0.1], [106, 12, 40, 72, 0.1], [19, 18, 30, 16, 0.3], [19, 38, 30, 16, 1], [19, 58, 30, 16, 0.3], [65, 18, 30, 16, 1], [65, 38, 30, 16, 0.3], [111, 18, 30, 16, 0.3]],
  canvas: [[16, 14, 32, 28, 1], [56, 22, 32, 28, 0.35], [100, 12, 44, 24, 0.18], [28, 50, 44, 22, 0.18], [84, 56, 28, 18, 0.35], [118, 44, 26, 30, 1], [80, 48, 5, 5, 0.8, 3]],
  chat: [[14, 12, 12, 12, 0.4, 6], [31, 12, 62, 16, 0.2, 5], [70, 33, 76, 16, 1, 5], [14, 54, 12, 12, 0.4, 6], [31, 54, 84, 22, 0.2, 5]],
  learn: [[14, 12, 132, 5, 0.18], [14, 12, 84, 5, 1], [14, 25, 86, 7, 0.5], ...[39, 54, 69].flatMap((y, i): Box[] => [[14, y, 132, 11, 0.14], [18, y + 2.5, 6, 6, i === 1 ? 1 : 0.4, 3], [30, y + 3.5, 60 - i * 12, 4, 0.35]])],
  chart: [[14, 12, 38, 14, 0.2], [58, 12, 38, 14, 0.2], [102, 12, 44, 14, 0.2], [14, 60, 14, 16, 0.3], [34, 50, 14, 26, 0.3], [54, 55, 14, 21, 0.3], [74, 42, 14, 34, 0.3], [94, 47, 14, 29, 0.3], [114, 34, 14, 42, 1], [134, 40, 12, 36, 0.3]],
  table: [[14, 12, 54, 8, 0.5], [118, 11, 28, 10, 1], ...[28, 41, 54, 67].flatMap((y): Box[] => [[14, y, 9, 9, 0.35, 5], [28, y + 2, 46, 5, 0.35], [84, y + 2, 26, 5, 0.18], [124, y + 1, 22, 7, y === 41 ? 1 : 0.18, 4]])],
  people: [0, 46, 92].flatMap((x, i): Box[] => [[14 + x, 12, 40, 60, 0.12, 4], [25 + x, 18, 18, 18, i === 1 ? 1 : 0.4, 9], [21 + x, 42, 26, 5, 0.45], [25 + x, 51, 18, 4, 0.2], [21 + x, 60, 26, 7, i === 1 ? 1 : 0.2]]),
  files: [0, 34, 68, 102].flatMap((x, i): Box[] => [[14 + x, 14, 13, 6, i === 1 ? 1 : 0.3], [14 + x, 18, 30, 20, i === 1 ? 1 : 0.3], [14 + x, 50, 24, 28, 0.16], [18 + x, 56, 16, 3, 0.4], [18 + x, 63, 12, 3, 0.4]]),
  panel: [[14, 11, 30, 64, 0.1], [18, 17, 22, 5, 1], [18, 27, 18, 4, 0.3], [18, 36, 20, 4, 0.3], [18, 45, 16, 4, 0.3], ...[11, 28, 45, 62].flatMap((y, i): Box[] => [[52, y, 94, 13, 0.12], [57, y + 4, 36, 5, 0.35], [126, y + 3, 15, 7, i % 2 ? 0.3 : 1, 4]])],
  map: [[0, 0, 160, 84, 0.06, 0], [0, 50, 160, 6, 0.18, 0], [44, 0, 6, 84, 0.18, 0], [112, 0, 6, 50, 0.18, 0], [10, 10, 26, 32, 0.12], [58, 10, 46, 32, 0.12], [58, 62, 90, 16, 0.12], [47, 52, 66, 2, 1, 0], [112, 24, 2, 30, 1, 0], [42, 48, 10, 10, 1, 5], [107, 14, 12, 12, 1, 6]],
  shop: [0, 46, 92].flatMap((x): Box[] => [[14 + x, 12, 40, 38, 0.2], [14 + x, 55, 30, 5, 0.4], [14 + x, 64, 18, 5, 0.2], [42 + x, 62, 12, 9, 1]]),
  page: [[14, 11, 18, 6, 1], [96, 12, 14, 4, 0.25], [114, 12, 14, 4, 0.25], [132, 12, 14, 4, 0.25], [14, 28, 58, 8, 0.5], [14, 40, 46, 5, 0.2], [14, 51, 28, 11, 1], [88, 26, 58, 38, 0.2], [14, 72, 40, 12, 0.14], [60, 72, 40, 12, 0.14], [106, 72, 40, 12, 0.14]],
  poster: [[0, 0, 160, 84, 0.08, 0], [86, 0, 74, 84, 1, 0], [14, 18, 60, 11, 0.6], [14, 33, 46, 11, 0.6], [14, 51, 40, 4, 0.25], [14, 63, 26, 9, 0.8]],
  count: [[50, 12, 60, 6, 0.5], ...[0, 35, 70, 105].flatMap((x, i): Box[] => [[14 + x, 26, 27, 26, i === 3 ? 1 : 0.2, 4], [21 + x, 35, 13, 8, i === 3 ? 0.9 : 0.5]]), [44, 63, 72, 10, 0.25, 5]],
  phone: [[14, 20, 56, 8, 0.5], [14, 32, 44, 5, 0.2], [14, 47, 24, 10, 1], [42, 47, 24, 10, 0.25], [96, 8, 42, 76, 0.22, 6], [101, 16, 32, 22, 1], [101, 43, 32, 5, 0.4], [101, 53, 14, 14, 0.25], [119, 53, 14, 14, 0.25]],
  signup: [[40, 14, 80, 8, 0.5], [50, 27, 60, 5, 0.2], [28, 43, 72, 14, 0.18], [34, 48, 36, 4, 0.35], [104, 43, 28, 14, 1], [56, 65, 48, 4, 0.18]],
  article: [[14, 12, 30, 72, 0.1], [19, 18, 20, 4, 1], [19, 27, 18, 4, 0.25], [19, 36, 20, 4, 0.25], [19, 45, 15, 4, 0.25], [54, 13, 60, 8, 0.5], ...[29, 38, 47, 65, 74].map((y, i): Box => [54, y, i % 2 ? 78 : 92, 4, 0.22])],
  feed: [10, 47].flatMap((y, i): Box[] => [[30, y, 100, 32, 0.12, 4], [36, y + 5, 9, 9, i ? 0.4 : 1, 5], [49, y + 7, 34, 5, 0.5], [36, y + 19, 86, 3, 0.25], [36, y + 25, 60, 3, 0.25]]),
  code: [[14, 10, 132, 66, 0.1, 4], [20, 16, 5, 5, 0.4, 3], [28, 16, 5, 5, 0.4, 3], [36, 16, 5, 5, 0.4, 3], [22, 30, 26, 4, 1], [52, 30, 40, 4, 0.35], [30, 39, 46, 4, 0.35], [80, 39, 20, 4, 1], [30, 48, 30, 4, 0.35], [38, 57, 52, 4, 0.2], [22, 66, 14, 4, 1]],
  editor: [[14, 10, 132, 10, 0.14], ...[19, 29, 39, 54].map((x, i): Box => [x, 12.5, 5, 5, i === 1 ? 1 : 0.45]), [14, 29, 70, 8, 0.5], [14, 44, 124, 4, 0.22], [14, 53, 110, 4, 0.22], [14, 62, 56, 8, 1], [73, 60, 2, 12, 0.8, 0]],
  search: [[14, 12, 104, 13, 0.18, 6], [20, 16, 5, 5, 0.6, 3], [122, 12, 24, 13, 1, 6], ...[34, 51, 68].flatMap((y): Box[] => [[14, y, 14, 11, 0.25], [34, y + 1, 62, 4, 0.45], [34, y + 8, 96, 3, 0.18]])],
  media: [[14, 12, 62, 60, 1], [82, 12, 64, 27, 0.3], [82, 45, 29, 27, 0.2], [117, 45, 29, 27, 0.2]],
  photo: [[14, 10, 88, 64, 0.16], [44, 24, 28, 40, 1, 8], [36, 66, 44, 3, 0.4], [108, 10, 38, 17, 0.35], [108, 33.5, 38, 17, 0.2], [108, 57, 38, 17, 0.2]],
  video: [[14, 10, 132, 54, 0.16], [68, 25, 24, 24, 1, 12], [77, 32, 2.5, 10, 0.9, 0], [82, 32, 2.5, 10, 0.9, 0], [14, 71, 132, 4, 0.2], [14, 71, 48, 4, 1], [59, 69, 8, 8, 1, 4]],
  room: [[14, 10, 94, 64, 0.12], [30, 38, 62, 14, 1, 5], [26, 48, 70, 14, 1, 5], [32, 62, 4, 6, 0.5], [86, 62, 4, 6, 0.5], [114, 10, 32, 5, 0.4], ...cells(3, 2, 114, 20, 8, 8, 4, [0]), [114, 48, 32, 5, 0.2], [114, 63, 32, 11, 1]],
  flow: [[14, 16, 34, 18, 0.3], [14, 52, 34, 18, 0.3], [48, 24, 18, 2, 0.35, 0], [48, 60, 18, 2, 0.35, 0], [66, 24, 2, 38, 0.35, 0], [68, 42, 8, 2, 0.35, 0], [76, 28, 32, 30, 1, 6], [108, 42, 10, 2, 0.35, 0], [118, 32, 28, 22, 0.3]],
  ticket: [[22, 18, 80, 48, 0.2, 6], [106, 18, 32, 48, 1, 6], [30, 26, 46, 8, 0.5], [30, 40, 34, 4, 0.3], [30, 50, 26, 8, 0.3], ...[0, 4, 9, 12, 17].map((x, i): Box => [111 + x, 28, i % 2 ? 1.5 : 3, 28, 0.9, 0])],
  game: [[14, 12, 40, 5, 0.18], [14, 12, 26, 5, 1], [136, 11, 10, 8, 0.35], [0, 74, 62, 10, 0.35, 0], [78, 62, 34, 6, 0.35], [122, 46, 30, 6, 0.35], [30, 58, 12, 16, 1, 3], [32, 48, 8, 8, 1, 4], [90, 50, 7, 7, 0.6, 4], [133, 33, 7, 7, 0.6, 4], [56, 40, 7, 7, 0.6, 4]],
  city: [[0, 72, 160, 12, 0.3, 0], [16, 44, 22, 28, 0.25, 0], [42, 26, 26, 46, 1, 0], [72, 52, 20, 20, 0.25, 0], [96, 36, 22, 36, 0.4, 0], [122, 56, 24, 16, 0.18, 0], ...cells(2, 4, 47, 32, 5, 5, 4, []).map(([x, y, w, h]): Box => [x, y, w, h, 0.6, 1]), [122, 11, 24, 9, 1, 4], [14, 12, 34, 7, 0.3, 3]],
  bag: [[14, 10, 46, 64, 0.12, 4], [30, 18, 14, 14, 0.45, 7], [27, 35, 20, 28, 1, 5], ...cells(4, 3, 70, 10, 16, 16, 4, [1, 6]), [70, 69, 76, 5, 0.18], [70, 69, 50, 5, 1]],
  sim: [[14, 11, 44, 11, 0.2, 5], [17, 13.5, 6, 6, 1, 3], [27, 14.5, 24, 4, 0.5], [42, 32, 42, 42, 1, 21], [54, 44, 18, 18, 0.9, 9], ...[11, 33, 55].flatMap((y, i): Box[] => [[104, y, 42, 18, 0.16, 4], [109, y + 4, 10, 10, i ? 0.35 : 1], [123, y + 5, 18, 3, 0.45], [123, y + 11, 12, 3, 0.25]])],
};
const Screen = ({ sketch }: { sketch: Sketch }) => (
  <svg viewBox="0 0 160 84" aria-hidden="true">
    {BOXES[sketch].map(([x, y, width, height, opacity, rx = 2], i) => <rect key={i} className={opacity === 1 ? 'on' : ''} {...{ x, y, width, height, rx, opacity }} />)}
  </svg>
);

/** Kolor szkiców: pierwsza marka startera, która nie jest prawie czarna. */
const accent = (starter: Starter) => starter.integrations.map((service) => BRAND[service] ?? '#000000').find((hex) => {
  const parts = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return Math.max(...parts) - Math.min(...parts) > 60;
}) ?? 'var(--link)';

/** Strona startera: do czego się nada, co ma w środku i co zrobi Koordo. */
const Details = ({ starter }: { starter: Starter }) => (
  <div className="starters details" tabIndex={0} role="region" aria-label={starter.name} style={{ '--accent': accent(starter) } as CSSProperties}>
    <Marks starter={starter} />
    <div className="lead">
      <h2>{starter.name}</h2>
      <p>{t(...starter.blurb)}</p>
    </div>
    <section>
      <h3>{t('What you can build', 'Co możesz z tego zrobić', 'Qué puedes crear')}</h3>
      <div className="examples">
        {EXAMPLES_OF[starter.id].map((key) => <figure key={key}><Screen sketch={sketchOf(key)!} /><figcaption><Labelled text={t(...EXAMPLES[key])} /></figcaption></figure>)}
      </div>
    </section>
    <section>
      <h3>{t('Features agents will build', 'Funkcje, które zbudują agenci', 'Funciones que crearán los agentes')}</h3>
      <div className="features">{starter.features.map((key) => <Labelled key={key} text={t(...FEATURES[key])} />)}</div>
    </section>
    <section>
      <h3>{t('What it is made of', 'Z czego się składa', 'De qué se compone')}</h3>
      <ul>
        {frameworksOf(starter).map((name) => <li key={name} className="wide"><span className="icon tech"><TechMark name={name} /></span><span><i>{name}</i> {t(...TECH_NOTES[name])}</span></li>)}
        {starter.integrations.map((service) => service !== 'context7' && <li key={service}><ServiceIcon service={service} /><span><i>{TITLES_OF_SERVICES[service]}</i> {t(...SERVICE_NOTES[service])}</span></li>)}
      </ul>
    </section>
    <section>
      <h3>{t('What happens next', 'Co będzie dalej', 'Qué pasa después')}</h3>
      <ol>
        <li>{scaffoldOf(starter)
          ? <Labelled text={t('Skeleton: Koordo creates the project with the official generator.', 'Szkielet: Koordo zakłada projekt oficjalnym kreatorem.', 'Esqueleto: Koordo crea el proyecto con el generador oficial.')} />
          : <Labelled text={t('Empty folder: this stack has no generator for Koordo, so agents set it up.', 'Pusty folder: ten zestaw nie ma kreatora dla Koordo, więc założą go agenci.', 'Carpeta vacía: este stack no tiene generador para Koordo; lo montan los agentes.')} />}</li>
        <li><Labelled text={t('Services: you choose what to connect. Most need an account, some are paid.', 'Usługi: wybierasz, co połączyć. Większość wymaga konta, część jest płatna.', 'Servicios: eliges qué conectar. La mayoría pide una cuenta y algunos son de pago.')} /></li>
        <li><Labelled text={t('Brief: it waits in the message field. Agents start after you send it.', 'Zlecenie: czeka w polu wiadomości. Agenci ruszą, gdy je wyślesz.', 'Encargo: espera en el campo de mensaje. Los agentes empiezan al enviarlo.')} /></li>
      </ol>
    </section>
  </div>
);

/** `close` zamyka całe okno, a `start` to starter, z którego formularza ktoś się cofnął. */
export function StarterGallery({ start, pick, close }: { start?: Starter; pick: (starter: Starter) => void; close: () => void }) {
  const [seen, setSeen] = useState(start);
  const list = useRef<HTMLDivElement>(null);
  // lista zostaje pod spodem, więc wraca w to samo miejsce, a fokus na tę samą kartę
  const leave = () => {
    const id = seen?.id;
    setSeen(undefined);
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-id="${id}"]`)?.focus());
  };
  // kategoria albo framework; pusto znaczy wszystkie
  const [filter, setFilter] = useState('');
  // klawiatura od razu przewija listę, a Tab idzie po kartach
  useEffect(() => { if (!start) list.current?.focus(); }, []);
  const label = filter in KINDS ? t(...KINDS[filter as Kind]) : filter || t('All', 'Wszystkie', 'Todas');
  const item = (value: string, name: string, icon: ReactNode) => (
    <button type="button" key={value} className={filter === value ? 'on' : ''} aria-pressed={filter === value} onClick={() => (setFilter(value), setSeen(undefined))}>
      {icon}
      {name}
      <small>{startersOf(value).length}</small>
    </button>
  );
  const line = (icon: ReactNode) => <svg viewBox="0 0 24 24" aria-hidden="true">{icon}</svg>;
  return (
    <>
      <nav aria-label={t('Categories', 'Kategorie', 'Categorías')}>
        <h3>{line(<path d="M12 3l9 5-9 5-9-5 9-5zm-9 9l9 5 9-5" />)}{t('Starters', 'Startery', 'Plantillas')}</h3>
        {item('', t('All', 'Wszystkie', 'Todas'), line(<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z" />))}
        {(Object.keys(KINDS) as Kind[]).map((key) => item(key, t(...KINDS[key]), line(ICONS[key])))}
        <h3>{line(<path d="M9 4c-3 0-3 2-3 4s0 3-3 4c3 1 3 2 3 4s0 4 3 4M15 4c3 0 3 2 3 4s0 3 3 4c-3 1-3 2-3 4s0 4-3 4" />)}{t('Frameworks', 'Frameworki', 'Frameworks')}</h3>
        {FRAMEWORKS.map((name) => item(name, name, <TechMark name={name} />))}
      </nav>
      <div className="page">
        <header>
          <span>{seen ? t(...KINDS[seen.kind]) : label}</span>
          <button type="button" className="x" aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
            <svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </header>
        {/* klucz: nowy filtr zaczyna się od góry listy */}
        <div className="starters" key={filter} ref={list} tabIndex={-1} hidden={!!seen}>
          {startersOf(filter).map((starter) => (
            <button type="button" key={starter.id} data-id={starter.id} onClick={() => setSeen(starter)}>
              <Marks starter={starter} />
              <b>{starter.name}</b>
              <small>{t(...starter.blurb)}</small>
              <span className="features">{starter.features.map((key) => <Labelled key={key} text={t(...FEATURES[key])} />)}</span>
            </button>
          ))}
        </div>
        {seen && (
          <>
            <Details starter={seen} />
            <Layer close={leave} />
            <div className="buttons">
              <button type="button" onClick={leave}>{t('Back', 'Wstecz', 'Atrás')}</button>
              <button type="button" className="primary" autoFocus onClick={() => pick(seen)}>{t('Use this starter', 'Użyj tego startera', 'Usar esta plantilla')}</button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
