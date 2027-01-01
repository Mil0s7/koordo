import { invoke } from './invoke.ts';
import { listen } from '@tauri-apps/api/event';
import { createContext, useContext, Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { BranchStep } from './BranchStep.tsx';
import { branchView, subscribeBranch, waitingForBranch } from './branchStart.ts';
import Markdown, { defaultUrlTransform } from 'react-markdown';
import { Actions, useActions } from './Actions.tsx';
import { WorkMode, type ModeControls } from './WorkMode.tsx';
import { AgentWave } from './AgentWave.tsx';
import { live, placeOf } from './actions.ts';
import { Answer } from './Answer.tsx';
import { Row } from './Cloud.tsx';
import { TechMark } from './Tech.tsx';
import { Review, Unproven } from './Review.tsx';
import { ReviewSteps } from './ReviewSteps.tsx';
import { GitBar } from './GitBar.tsx';
import { ChannelIcon } from './ChannelIcon.tsx';
import { askedLine, clock, idle, isSilent, liveSteps, pendingIndex, thought, waitsOn, type Worktree, type ImageSource, imageRequest, readOnly } from './state.ts';
import { web } from './web.ts';
import { Diagram } from './Diagram.tsx';
import { Install } from './Install.tsx';
import { RobloxAssets } from './RobloxAssets.tsx';
import { enabledEditor } from './editors.ts';
import { Opened } from './IntegrationCard.tsx';
import { CARDS, ServiceCard, type Card } from './ServiceCard.tsx';
import { SignIn } from './SignIn.tsx';
import { icons, SupabaseStep } from './SupabaseStep.tsx';
import { Face } from './Face.tsx';
import { DeployStep, skipsDeploy } from './DeployStep.tsx';
import { type Site } from './GitHub.tsx';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';
import type { MenuState } from './Menu.tsx';
import { type CardStep, cardSteps, milestones, stepCards } from './milestones.ts';
import { mentions, type Known } from './mentions.ts';
import { pastedPaths, withPaths } from './chatPaths.ts';
import { dropPaths, hasFiles, onCard } from './drop.ts';
import { Commits } from './Commits.tsx';
import { Attachment, isImage, saveImage, Attached, Shot } from './Shots.tsx';
import remarkGfm from 'remark-gfm';
import claude from './logos/claude.svg';
import logo from './logos/logo.png';
import openai from './logos/openai.svg';
import opencode from './logos/opencode.svg';
import ollama from './logos/ollama.png';
import llamacpp from './logos/llamacpp.png';
import agy from './logos/agy.svg';
import qwen from './logos/qwen.svg';
import rojo from './logos/rojo.svg';
import cursor from './logos/cursor.svg';
import zai from './logos/models/zai.svg';
import deepseek from './logos/models/deepseek.svg';
import kimi from './logos/models/kimi.svg';
import minimax from './logos/models/minimax.svg';
import grok from './logos/models/grok.svg';
import gemini from './logos/models/gemini.svg';
import mistral from './logos/models/mistral.svg';
import mimo from './logos/models/mimo.svg';
import meta from './logos/models/meta.svg';
import nvidia from './logos/models/nvidia.svg';
import hunyuan from './logos/models/hunyuan.svg';
import longcat from './logos/models/longcat.svg';
import stepfun from './logos/models/stepfun.svg';
import { tokensLabel, tokensTitle } from './tokens.ts';
import { addressee, agentColor, crew, duration, engineOf, isFailure, limitHit, logoOf, mainOf, ME, noImagesOnFree, signInFor, soloAgent, standIns, ROLE_COLORS, SERVICES, stepGroups, stepLabel, stepService, TITLES, type Accounts, type Chat as AgentChat, type Host, type Logo, type Note, type Post, type Project, type Reply, type Subagent, type Tool } from './state.ts';

// Znaki należą do właścicieli i służą tylko do pokazania, które narzędzie odpowiada.
export const LOGOS: Record<Logo, string> = { claude, codex: openai, opencode, agy, qwen, cursor, ollama, llamacpp, zai, deepseek, kimi, minimax, grok, gemini, mistral, mimo, meta, nvidia, hunyuan, longcat, stepfun };

/** Programy spoza czwórki narzędzi: nazwa w tekście i jej znak w kolorze marki. */
const PROGRAM_MARKS: Record<string, { icon: string; color: string }> = { 'qwen code': { icon: qwen, color: '#082dff' }, rojo: { icon: rojo, color: '#e13835' } };

/** Wpisany tekst pocięty na zwykłe kawałki i oznaczenia agentów. */
const marked = (config: { agents: { name: string }[] }, text: string): { text: string; name?: string }[] => {
  const names = [...config.agents].sort((a, b) => b.name.length - a.name.length).map((a) => a.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!names.length) return [{ text }];
  const parts: { text: string; name?: string }[] = [];
  let last = 0;
  for (const m of text.matchAll(new RegExp(`(?<=^|\\s)@(${names.join('|')})(?![\\p{L}\\p{N}])`, 'giu'))) {
    if (m.index > last) parts.push({ text: text.slice(last, m.index) });
    parts.push({ text: m[0], name: config.agents.find((a) => a.name.toLowerCase() === m[1].toLowerCase())!.name });
    last = m.index + m[0].length;
  }
  return [...parts, { text: text.slice(last) }];
};

export function Avatar({ name, color, tool, size = 32 }: { name: string; color: string; tool?: Logo; size?: number }) {
  // wiadomości od samego programu mają jego logo
  if (name === 'koordo') return <img className="avatar" src={logo} alt="" style={{ width: size, height: size, background: 'none' }} />;
  return (
    <span className={`avatar ${tool ?? ''}`} style={{ width: size, height: size, fontSize: size / 2, background: tool ? undefined : `color-mix(in srgb, ${color} 55%, #1a1a1e)` }}>
      {tool ? <img src={LOGOS[tool]} alt="" /> : name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** Nick agenta ze znakiem jego narzędzia, poza treścią wiadomości (w treści robi to Mention). */
export function Nick({ name, known, at }: { name: string; known: Known; at?: boolean }) {
  const agent = known.agents.find((a) => a.name === name);
  return (
    <b className="nick" style={{ color: agent?.color }}>
      {agent && <Avatar name={name} color="" tool={agent.tool} size={17} />}
      {at && '@'}
      {name}
    </b>
  );
}

/** Tyle ostatnich wiadomości jest w oknie; starsze dochodzą na żądanie. */
export const GallerySource = createContext<Post | undefined>(undefined);
const PAGE = 100;

/** Nick w kolorze agenta, a przy projekcie i programie ich znak. */
function Mention({ kind, name, known, children }: { kind: string; name: string; known: Known; children: React.ReactNode }) {
  const agent = kind === 'agent' ? known.agents.find((a) => a.name === name) : undefined;
  const color = kind === 'sign' ? `var(--${name === 'ok' ? 'green' : 'red'})` : kind === 'agent' ? agent?.color : known.projects.find((p) => p.folder === name)?.color;
  const style = { '--color': color } as React.CSSProperties;
  const tool = ({ claude: 'claude', chatgpt: 'codex', codex: 'codex', opencode: 'opencode', antigravity: 'agy', 'qwen code': 'qwen', 'cursor cli': 'cursor', ollama: 'ollama', 'llama.cpp': 'llamacpp' } as Record<string, Tool>)[name];
  return (
    <span
      // „Claude” bez „@” to marka, nawet gdy ktoś z zespołu tak się nazywa: ma logo, ale nie wygląda jak oznaczenie agenta
      className={`mention m-${kind}`}
      style={style}
      // kliknięcie nicku wybiera agenta; obsługuje je lista wiadomości
      {...(agent && !agent.gone ? { 'data-agent': name, role: 'button', tabIndex: 0, title: `${t('Write to', 'Pisz do', 'Escribir a')}: ${name}` } : {})}
    >
      {kind === 'agent' && color && <Avatar name={name} color="" tool={agent?.tool} size={17} />}
      {kind === 'tech' && <TechMark name={name} />}
      {kind === 'project' && <i className="tile"><Face folder={name} /></i>}
      {kind === 'program' &&
        (tool || name === 'koordo' ? (
          <Avatar name={name} color="" tool={tool} size={17} />
        ) : PROGRAM_MARKS[name] ? (
          <i className="mark" title={name} style={{ background: PROGRAM_MARKS[name].color, maskImage: `url("${PROGRAM_MARKS[name].icon}")` }} />
        ) : (
          name === '21st.dev' ? <Mark service="magic" /> : name in SERVICES && <Mark service={name as keyof typeof SERVICES} />
        ))}
      {children}
    </span>
  );
}

/** Ikona „kopiuj”; ptaszek dopiero wtedy, gdy tekst naprawdę jest w schowku. */
function CopyButton({ text, className = 'copy', label: action }: { text: () => string; className?: string; label?: string }) {
  const [done, setDone] = useState(false);
  const copy = () => {
    // po HTTP w sieci lokalnej przeglądarka nie daje schowka
    void navigator.clipboard?.writeText(text()).then(() => {
      setDone(true);
      setTimeout(() => setDone(false), 1500);
    }, () => {});
  };
  const label = done ? t('Copied', 'Skopiowano', 'Copiado') : action ?? t('Copy', 'Kopiuj', 'Copiar');
  return (
    <button className={className} onClick={copy} title={label} aria-label={label}>
      {done ? (
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
      ) : (
        <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 5.5v-2a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 3.5V9A1.5 1.5 0 0 0 4 10.5h1.5" /></svg>
      )}
    </button>
  );
}

function QuoteBlock({ children }: { children: React.ReactNode }) {
  const quote = useRef<HTMLQuoteElement>(null);
  return (
    <div className="quote-box">
      <blockquote ref={quote}>{children}</blockquote>
      <CopyButton label={t('Copy quote', 'Kopiuj cytat', 'Copiar cita')} text={() => quote.current?.innerText.trim() ?? ''} />
    </div>
  );
}

/** Blok kodu z przyciskiem „kopiuj”, widocznym po najechaniu. */
function CodeBlock({ children }: { children: React.ReactNode }) {
  const pre = useRef<HTMLPreElement>(null);
  return (
    <div className="codebox">
      <pre ref={pre}>{children}</pre>
      <CopyButton text={() => pre.current?.textContent?.replace(/\n$/, '') ?? ''} />
    </div>
  );
}

const services = (steps: string[]) => [...new Set(steps.map(stepService).filter((x) => x !== undefined))];

/** Wiersz kroku: z lewej ptaszek (skończony) albo kropki (trwa), a znak usługi przy jej nazwie. */
function Step({ step, done }: { step: string; done?: boolean }) {
  const service = stepService(step);
  return (
    <div className={done ? 'step done' : 'step now'}>
      {done ? (
        <svg viewBox="0 0 16 16"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
      ) : (
        <span className="dots"><i /><i /><i /></span>
      )}
      {service && <Mark service={service} />}
      <span className={done ? undefined : 'shimmer'} title={stepLabel(step)}>
        {/* długie polecenie łamie się po | i /, a nie spada w całości do następnej linii */}
        {stepLabel(step).match(/[^|\\/]+[|\\/]*|[|\\/]+/g)?.map((part, i) => <Fragment key={i}>{part}<wbr /></Fragment>)}
      </span>
    </div>
  );
}

/** Podagenci jako kroki: nazwa, co robi, rodzaj i czas pracy. */
function Subagents({ list, now }: { list: Subagent[]; now: number }) {
  return list.map((x) => {
    const working = x.state === 'working';
    const title = x.title || t('Subagent', 'Podagent', 'Subagente');
    return (
      <div key={x.id} className={working ? 'step now' : 'step done'}>
        {working ? (
          <span className="dots" role="img" aria-label={t('working', 'pracuje', 'trabajando')}><i /><i /><i /></span>
        ) : x.state === 'done' ? (
          <svg viewBox="0 0 16 16" role="img" aria-label={t('done', 'gotowe', 'listo')}><path d="M3 8.5l3.2 3L13 4.5" /></svg>
        ) : (
          <svg viewBox="0 0 16 16" className="failed" role="img" aria-label={t('did not finish', 'nie skończył', 'no terminó')}><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" /></svg>
        )}
        <span className="helper" title={[title, x.step].filter(Boolean).join(' · ')}>
          <b className={working ? 'shimmer' : undefined}>{title}</b>
          {working && x.step && <small>{x.step}</small>}
        </span>
        <small className="helper-meta">{[x.type, duration(Math.max(0, Math.floor(((x.ended ?? now) - x.started) / 1000)))].filter(Boolean).join(' · ')}</small>
      </div>
    );
  });
}

/** Cytat w jednej linii: na co jest ta odpowiedź. */
function Quote({ reply, known }: { reply: Reply; known: Known }) {
  return (
    <div className="quoted" title={reply.text}>
      {reply.author === ME ? <b>{t('You', 'Ty', 'Tú')}</b> : <Nick name={reply.author} known={known} />}
      <span>{reply.text.slice(0, 200)}</span>
    </div>
  );
}

// memo: gotowa wiadomość się nie zmienia, więc pisanie nie formatuje markdowna od nowa
function WorktreeBadge({ tree }: { tree?: Worktree }) {
  // bez gita nie ma czego pokazać, a nazwę projektu widać już nad kanałami; folder worktree zostaje w podpowiedzi
  if (!tree?.branch) return null;
  const label = tree.branch;
  return (
    <span className="worktree-badge" title={`Git worktree · ${tree.name} · ${label}`}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="4" cy="3" r="1.7" /><circle cx="4" cy="13" r="1.7" /><circle cx="12" cy="4" r="1.7" />
        <path d="M4 5v6m8-5c0 4-8 1-8 5" />
      </svg>
      <span>{label}</span>
    </span>
  );
}

/** Kroki Koordo z sąsiednich wpisów w jednej karcie; `live` to krok, który jeszcze trwa. */
const StepCard = memo(function StepCard({ posts, later, live }: { posts: Post[]; later: Post[]; live?: React.ReactNode }) {
  const [first] = posts;
  const steps = cardSteps(posts, later);
  const row = (step: CardStep, i: number) => (
    <SupabaseStep
      key={i}
      pending={step.state === 'wait' || step.state === 'warning'}
      icon={icons.clock}
      check={step.keys && live ? <span className="dots"><i /><i /><i /></span> : step.state === 'failed' ? <span className="supabase-status failed"><svg viewBox="0 0 20 20"><path d="m5.5 5.5 9 9m0-9-9 9" /></svg></span> : undefined}
      title={<>{step.service && <Mark service={step.service} />}{step.title}</>}
      detail={step.keys ? (
        <details className="env-keys">
          <summary title={t('GitHub does not have these keys, so Koordo deploys the site a second time from this computer.', 'GitHub nie ma tych kluczy, więc Koordo wdraża stronę drugi raz z tego komputera.', 'GitHub no tiene estas claves, así que Koordo despliega el sitio por segunda vez desde este equipo.')}>
            <span className={live ? 'shimmer' : undefined}>{live ? t('Building from GitHub, then deploys with your .env keys', 'Buduje z GitHuba, potem wdroży z kluczami z .env', 'Compila desde GitHub y luego despliega con tus claves de .env') : step.detail} · {step.keys.length}</span>
          </summary>
          <ul>{step.keys.map((name) => <li key={name}>{name}</li>)}</ul>
        </details>
      ) : step.detail}
    />
  );
  return (
    <article className="message">
      <Avatar name="koordo" color="" />
      <div className="body">
        <header>
          <strong>koordo</strong>
          <WorktreeBadge tree={first.worktree} />
          <time>{first.time}</time>
        </header>
        <div className={first.review ? 'card work' : 'contents'}>
          {first.review && <ReviewSteps report={first.review} />}
          <div className="card cloud supabase-card step-card">
            {steps.map(row)}
            {!steps.some((step) => step.keys) && live}
          </div>
        </div>
      </div>
    </article>
  );
}, (a, b) => a.later.length === b.later.length && a.live === b.live && a.posts.length === b.posts.length && a.posts.every((post, i) => post === b.posts[i]));

type OpenMenu = (e: React.MouseEvent, items: MenuState['items']) => void;

/** `openMenu`: tylko na czacie, razem z nim przycisk odpowiedzi; musi być stałe, żeby memo działało.
 * `swap`: imiona tych, którzy mogą przejąć zadanie po wyczerpanym limicie, po jednym w linii (napis, żeby memo działało). */
/** Ile rzeczy z tej wiadomości trafiło na kanały. Pytania pokazane jako karty pomija, bo mówią to samo. */
function Filed({ filed, asked }: { filed: string; asked: boolean }) {
  // zapis jest w języku z chwili wiadomości, a starsze wpisy mają znak # przed kanałem
  const list = filed.replaceAll('#', '').split(' · ').flatMap((part) => {
    const [name, count] = part.split(': ');
    const channel = /^(decisions|decyzje|decisiones)$/.test(name) ? 'decisions' : /^(ideas|pomysły)$/.test(name) ? 'ideas' : 'build';
    return asked && channel === 'decisions' ? [] : [{ name, count, channel }];
  });
  if (!list.length) return null;
  return (
    <div className="filed-list">
      {list.map(({ name, count, channel }) => (
        <span key={name} title={t('Saved to this channel', 'Zapisano na tym kanale', 'Guardado en este canal')}>
          <ChannelIcon name={channel} />
          {name} <b>+{count}</b>
        </span>
      ))}
    </div>
  );
}

function OpenGame({ folder, script }: { folder: string; script: string }) {
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const launch = () => {
    setOpening(true);
    setError('');
    void invoke('server_start', { folder, game: script }).then(() => {
      timer.current = setTimeout(() => setOpening(false), 3500);
    }, e => {
      setOpening(false);
      setError(String(e));
    });
  };
  return <div className="game-launch">
    <button className="retry" disabled={opening} aria-busy={opening} onClick={launch}>
      <span aria-hidden="true">▶</span> {opening ? t('Opening…', 'Otwieram…', 'Abriendo…') : /\.bat$/i.test(script)
        ? t('Run', 'Uruchom', 'Ejecutar') + ' ' + script
        : t('Open in Roblox Studio', 'Otwórz w Roblox Studio', 'Abrir en Roblox Studio')}
    </button>
    {error && <div role="alert">{error}</div>}
  </div>;
}

const decoded = (path: string) => {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
};

/** Tekst wiadomości: markdown ze znaczkami osób i usług. */
const Prose = memo(function Prose({ folder, known, children }: { folder?: string; known: Known; children: string }) {
  return (
    <div className="text">
      <Markdown
        remarkPlugins={[remarkGfm, mentions(known)]}
        // „C:/…” wygląda jak nieznany protokół; adresu obrazka i tak nikt nie otwiera, patrz `img`
        urlTransform={(url, key) => (key === 'src' ? url : defaultUrlTransform(url))}
        components={{
          blockquote: ({ children }) => <QuoteBlock>{children}</QuoteBlock>,
          span: ({ node: _, children, ...props }) => {
            const data = props as { 'data-kind'?: string; 'data-key'?: string };
            if (!data['data-kind']) return <span {...props}>{children}</span>;
            return <Mention kind={data['data-kind']} name={data['data-key']!} known={known}>{children}</Mention>;
          },
          // odnośniki nie mogą wyprowadzić okna z aplikacji, a obrazki sięgać do sieci
          a: ({ href, children }) => (
            // stronę otwiera przeglądarka; prawdziwy adres widać po najechaniu, a ścieżki plików zostają do przeczytania
            <a title={href} href={href} onClick={(e) => (e.preventDefault(), /^https?:\/\//i.test(href ?? '') && void invoke('open_url', { url: href }).catch((error) => alert(String(error))))}>
              {children}
            </a>
          ),
          // obraz z projektu czyta program; adres w sieci zostaje samym opisem
          img: ({ src, alt }) => (folder && typeof src === 'string' && !/^([a-z][a-z\d+.-]+:|\/\/)/i.test(src) ? <Shot folder={folder} path={decoded(src)} alt={alt} /> : <span>{alt}</span>),
          pre: ({ node: _, children }) => {
            const code = <CodeBlock>{children}</CodeBlock>;
            const { className, children: source } = (children as React.ReactElement<{ className?: string; children?: React.ReactNode }>).props;
            return className === 'language-mermaid' ? <Diagram source={String(source)}>{code}</Diagram> : code;
          },
          // tabela w takiej samej karcie jak kroki, ale bez zwijania, bo to część odpowiedzi
          table: ({ children }) => (
            <div className="card sheet">
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {children}
      </Markdown>
    </div>
  );
});

/** Zdania agenta zwykłym tekstem, a pod każdym zwinięte kroki, które zapowiada: po pracy liczy się odpowiedź. */
function Steps({ steps, folder, known }: { steps: string[]; folder?: string; known: Known }) {
  return stepGroups(steps).map((group, i) => (
    <Fragment key={i}>
      {group.said && <div className="said"><Prose folder={folder} known={known}>{group.said}</Prose></div>}
      {!!group.steps.length && (
        <details className="card steps">
          <summary>
            {t('Steps', 'Kroki', 'Pasos')}: {group.steps.length}
            {services(group.steps).map((service) => (
              <Mark key={service} service={service} />
            ))}
          </summary>
          <div>
            {group.steps.map((step, i) => (
              <Step key={i} step={step} done />
            ))}
          </div>
        </details>
      )}
    </Fragment>
  ));
}

export const Message = memo(function Message({ sourceRef, game, folder, post, known, hide, again, openMenu, after, swap, login, freePlan }: { sourceRef?: React.Ref<HTMLElement>; game?: string; /** projekt, z którego można pokazać obrazy agenta */ folder?: string; post: Post; known: Known; /** pytania pokazane pod spodem jako karty; ciąg, bo `memo` porównuje go po treści */ hide?: string; again?: boolean; openMenu?: OpenMenu; after?: string; swap?: string; login?: Tool; /** darmowy plan ChatGPT nie daje Codexowi obrazów */ freePlan?: boolean }) {
  // wiadomość sprzed zmiany zespołu wygląda tak jak wtedy, gdy powstała
  const seen: Known = post.cast ? { ...known, agents: post.cast.map((a) => ({ ...a, gone: !known.agents.some((k) => k.name === a.name && !k.gone) })) } : known;
  // zlecenie to wiadomość agenta zaczynająca się od @nicku i bez czasu pracy
  const to = post.author !== ME && post.took === undefined ? seen.agents.find((a) => a.name === addressee(seen.agents, post.text).to) : undefined;
  // odpowiedź na pytanie agenta: pytanie jako cytat w jednej linii, pod nim sama odpowiedź (agent dostaje całość)
  const decision = post.author === ME ? /^(?:@(.+?) )?(?:Decision on “|Decyzja w sprawie „|Decisión sobre “)([\s\S]*?)”: ([\s\S]*)$/.exec(post.text) : null;
  const text = (
    <Prose folder={folder} known={seen}>
      {decision ? decision[3] : to ? post.text.slice(to.name.length + 2) : (hide?.split('\0').reduce((all, line) => all.replace(line, ''), post.text) ?? post.text)}
    </Prose>
  );
  // zlecenie zaraz pod słowami tego samego agenta to dalszy ciąg tej samej pracy: bez drugiego awatara i nagłówka
  const joined = !!to && after === post.author;
  const send = (event: 'reply' | 'retry') => window.dispatchEvent(new CustomEvent(event, { detail: post }));
  const urgent = post.resume || post.retry || isFailure(post);
  const limit = limitHit(post);
  const retryLabel = post.fix ? t('Fix', 'Napraw', 'Arreglar') : post.resume || post.retry?.resumed ? t('Resume', 'Wznów', 'Reanudar') : t('Retry', 'Ponów', 'Reintentar');
  // po zmianie składu zlecenie ma już kogoś innego, więc „Ponów” też jest przekazaniem
  const heir = limit && post.retry && post.retry.to !== limit.name ? post.retry.to : undefined;
  const handovers = !web && urgent && swap?.split('\n').map((name) => (
    <button key={name} className="retry" onClick={() => window.dispatchEvent(new CustomEvent('handover', { detail: { post, to: name } }))}>
      {t('Hand to', 'Przekaż:', 'Pasar a')} <Nick name={name} known={known} />
    </button>
  ));
  const menu = (e: React.MouseEvent) => {
    // przy zaznaczonym tekście zostaje systemowe menu; na telefonie przytrzymanie zaznacza tekst
    const selection = window.getSelection();
    if (!openMenu || web || (selection?.toString() && selection.containsNode(e.currentTarget, true))) return;
    openMenu(e, () => [
      { label: t('Reply', 'Odpowiedz', 'Responder'), onClick: () => send('reply') },
      { label: t('Copy text', 'Kopiuj tekst', 'Copiar texto'), onClick: () => void navigator.clipboard?.writeText(post.text) },
      ...(urgent || again ? ['sep' as const, { label: retryLabel, onClick: () => send('retry') }] : []),
    ]);
  };
  return (
    <article ref={sourceRef} className={joined ? 'message joined' : 'message'} onContextMenu={menu}>
      {joined ? <span className="indent" /> : <Avatar name={post.author} color={post.color} tool={post.tool && logoOf({ tool: post.tool, model: post.model })} />}
      <div className="body">
        {!joined && <header>
          <strong style={{ color: post.color === '#fff' ? 'var(--strong)' : post.color }}>{post.author === ME ? t('You', 'Ty', 'Tú') : post.author}</strong>
          <WorktreeBadge tree={post.worktree} />
          <time>
            {post.time}
            {post.took !== undefined && ` · ${t('after', 'po', 'en')} ${duration(post.took)}`}
            {post.tokens && <span title={tokensTitle(post.tokens)}>{` · ${tokensLabel(post.tokens)}`}</span>}
          </time>
        </header>}
        {decision && (
          <div className="quoted" title={decision[2]}>
            {decision[1] && <Nick name={decision[1]} known={seen} at />}
            <span>{decision[2]}</span>
          </div>
        )}
        {post.reply && <Quote reply={post.reply} known={seen} />}
        <div className={post.review && (post.steps || post.subagents) ? 'card work' : 'contents'}>
        {post.review && <ReviewSteps report={post.review} />}
        {post.steps && <Steps steps={post.steps} folder={folder} known={seen} />}
        {!!post.subagents?.length && (
          <details className="card steps">
            <summary>{t('Subagents', 'Podagenci', 'Subagentes')}: {post.subagents.length}</summary>
            <div>
              <Subagents list={post.subagents} now={0} />
            </div>
          </details>
        )}
        </div>
        {to ? (
          // zlecenie bywa długie, a jego sens mówi już zdanie nad nim, więc czeka zwinięte
          <details className="card steps order">
            <summary>
              {t('Task for', 'Zlecenie dla', 'Tarea para')} <Nick name={to.name} known={seen} at />
            </summary>
            <CopyButton text={() => post.text.slice(to.name.length + 2)} />
            {text}
          </details>
        ) : limit ? (
          <div className="card cloud supabase-card step-card limit-notice">
            <SupabaseStep
              pending
              icon={icons.clock}
              title={t('Usage limit reached', 'Limit wyczerpany', 'Límite agotado')}
              detail={<><Nick name={limit.name} known={seen} />{limit.resets && ` · ${t('resets at', 'odnowi się:', 'se renueva:')} ${limit.resets}`}</>}
            />
            {!web && urgent && (
              <div className="limit-actions">
                {handovers}
                <button className="retry" onClick={() => send('retry')}>
                  {heir ? <>{t('Hand to', 'Przekaż:', 'Pasar a')} <Nick name={heir} known={known} /></> : `↻ ${retryLabel}`}
                </button>
              </div>
            )}
            <details className="env-keys">
              <summary>{t('Full message', 'Pełny komunikat', 'Mensaje completo')}</summary>
              {text}
            </details>
          </div>
        ) : (
          text
        )}
        {freePlan && (
          <div className="card cloud supabase-card step-card limit-notice">
            <SupabaseStep
              pending
              icon={icons.clock}
              title={t('You are on the free ChatGPT plan', 'Masz darmowy plan ChatGPT', 'Tienes el plan gratuito de ChatGPT')}
              detail={t(
                'It does not include images in Codex. Create one for free on chatgpt.com, or ask Antigravity or ComfyUI.',
                'Nie obejmuje on obrazów w Codex. Zrób obraz za darmo na chatgpt.com albo poproś Antigravity lub ComfyUI.',
                'No incluye imágenes en Codex. Crea una gratis en chatgpt.com o pídesela a Antigravity o ComfyUI.',
              )}
            />
            {!web && (
              <div className="limit-actions">
                <button className="retry" onClick={() => void invoke('open_url', { url: 'https://chatgpt.com/' }).catch((e) => alert(String(e)))}>
                  {t('Open ChatGPT', 'Otwórz ChatGPT', 'Abrir ChatGPT')}
                </button>
              </div>
            )}
          </div>
        )}
        {post.images?.map((path) => <Attachment key={path} path={path} />)}
        {game && folder && <OpenGame key={folder} folder={folder} script={game} />}
        {!web && !limit && (urgent || again) && (
          <div className={handovers ? 'limit-actions' : 'contents'}>
            <button className={urgent ? 'retry' : 'retry soft'} onClick={() => send('retry')}>
              {post.fix ? retryLabel : `↻ ${retryLabel}`}
            </button>
            {handovers}
          </div>
        )}
        {!web && login && (
          <button className="retry" onClick={() => window.dispatchEvent(new CustomEvent('agent-login', { detail: login }))}>
            {t('Sign in', 'Zaloguj się', 'Iniciar sesión')}: {TITLES[login]}
          </button>
        )}
        {openMenu && <CopyButton className="reply-button copy-button" text={() => post.text} />}
        {openMenu && (
          <button className="reply-button" title={t('Reply', 'Odpowiedz', 'Responder')} aria-label={t('Reply', 'Odpowiedz', 'Responder')} onClick={() => send('reply')}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M9 5 3.5 10.5 9 16M4 10.5h9.5a7 7 0 0 1 7 7V19" />
            </svg>
          </button>
        )}
        {post.filed && <Filed filed={post.filed} asked={!!hide} />}
      </div>
    </article>
  );
});

// Ilustracja aktywnego kroku, bez sugerowania procentu wykonania ani podglądu wyniku.
const ImageGeneration = memo(function ImageGeneration() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    let visible = false;
    const start = performance.now();

    const draw = (now: number) => {
      const t = reduced.matches ? 0 : (now - start) / 1000;
      const ax = 13 + 7 * Math.sin(t * .93);
      const ay = 13 + 6 * Math.cos(t * 1.14);
      const bx = 13 + 6 * Math.cos(t * 1.29 + 1);
      const by = 13 - 7 * Math.sin(t * .83 + .8);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const spacing = canvas.width / 27;
      for (let y = 0; y < 27; y++) {
        for (let x = 0; x < 27; x++) {
          const a = (x - ax) ** 2 + (y - ay) ** 2;
          const b = (x - bx) ** 2 + (y - by) ** 2;
          const wave = Math.min(1, .83 * Math.exp(-a / 84) + .62 * Math.exp(-b / 58));
          ctx.globalAlpha = .32 + .68 * wave;
          ctx.beginPath();
          ctx.arc((x + .5) * spacing, (y + .5) * spacing, spacing * (.064 + .18 * wave), 0, 2 * Math.PI);
          ctx.fill();
        }
      }
      if (!reduced.matches) frame = requestAnimationFrame(draw);
    };
    const sync = () => {
      cancelAnimationFrame(frame);
      if (!visible) return;
      ctx.fillStyle = getComputedStyle(canvas).color;
      draw(performance.now());
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    observer.observe(canvas);
    window.addEventListener('theme', sync);
    reduced.addEventListener('change', sync);
    return () => {
      observer.disconnect();
      window.removeEventListener('theme', sync);
      reduced.removeEventListener('change', sync);
      cancelAnimationFrame(frame);
    };
  }, []);
  return <canvas className="image-generation" ref={ref} width={648} height={648} aria-hidden="true" />;
});

/** Odpowiedź w budowie, w miejscu, w którym się pojawi: kto pracuje, jak długo i co już zrobił. */
function Pending({ folder, known, name, tool, engine, color, chat, queued }: { folder: string; known: Known; name: string; tool: Logo; engine: Tool; color: string; chat: AgentChat; queued: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  const live = liveSteps(engine, chat.steps, chat.live);
  const generatingImage = ['Generates an image', 'Generuje obraz', 'Genera una imagen'].includes(live.now);
  // wcześniejsze kroki czekają zwinięte pod swoim zdaniem, a otwarta karta pokazuje tylko ostatnie
  const last = live.done.map((step) => step.startsWith('\n')).lastIndexOf(true) + 1;
  const done = live.done.slice(last).slice(-8);
  // od kiedy trwa ta myśl; następny krok zaczyna liczenie od nowa
  const mind = thought(live.now);
  const stuck = waitsOn(live.now);
  const thinking = useRef({ key: '', at: 0 });
  const key = mind === undefined ? '' : `m${live.done.length}`;
  if (thinking.current.key !== key) thinking.current = { key, at: Date.now() };
  const branch = useSyncExternalStore(subscribeBranch, () => branchView(chat.run!));
  const waiting = useSyncExternalStore(subscribeBranch, () => waitingForBranch(chat.run));
  if (waiting && !branch) return null;
  if (branch) return (
    <article className="message">
      <Avatar name="koordo" color="" />
      <div className="body">
        <header><strong>koordo</strong><time>{clock(chat.started)}</time></header>
        <BranchStep run={chat.run!} view={branch} />
      </div>
    </article>
  );
  return (
    <article className="message pending" style={{ '--role': color } as React.CSSProperties}>
      <span className="pulse">
        <Avatar name={name} color={color} tool={tool} />
      </span>
      <div className="body">
        <header>
          <strong style={{ color }}>{name}</strong>
          <WorktreeBadge tree={chat.worktree} />
          <time>
            {duration(Math.max(0, Math.floor((now - chat.started) / 1000)))}
            {queued > 0 && ` · ${t('queued messages', 'wiadomości w kolejce', 'mensajes en cola')}: ${queued}`}
          </time>
        </header>
        <div className={chat.job?.review ? 'card work' : 'contents'}>
        {chat.job?.review && <ReviewSteps report={chat.job} />}
        <Steps steps={live.done.slice(0, last)} folder={folder} known={known} />
        <div className="card active-steps">
          {done.map((step, i) => (
            <Step key={live.done.length - done.length + i} step={step} done />
          ))}
          {generatingImage ? null : mind === undefined ? <Step step={live.now} /> : (
            <details className="mind">
              <summary title={t('Show the thoughts', 'Pokaż treść myśli', 'Mostrar lo que piensa')}>
                <Step step={`${t('Thinking…', 'Myśli…', 'Pensando…')} ${duration(Math.max(0, Math.floor((now - thinking.current.at) / 1000)))}`} />
              </summary>
              <div className="thoughts"><p>{mind}</p></div>
            </details>
          )}
          {!!chat.subagents?.length && (
            <div className="subagents">
              <small>{t('Subagents', 'Podagenci', 'Subagentes')}: {chat.subagents.filter((x) => x.state !== 'working').length}/{chat.subagents.length}</small>
              <Subagents list={chat.subagents} now={now} />
            </div>
          )}
          {isSilent(chat, now) && (
            <div className={stuck === 'command' || stuck === 'background' ? 'silent-agent calm' : 'silent-agent'} role="status">
              <span>{stuck === 'command' && t('The command may still be running.', 'Polecenie może jeszcze działać.', 'El comando puede seguir en ejecución.') + ' '}{stuck === 'background' && t('The agent will continue when the task ends.', 'Agent ruszy dalej, gdy zadanie się skończy.', 'El agente seguirá cuando termine la tarea.') + ' '}{t('No agent updates for', 'Brak wiadomości i kroków od', 'Sin novedades desde hace')} {duration(Math.floor((now - (chat.lastProgressAt ?? chat.started)) / 1000))}</span>
              {!web && stuck === 'browser' && chat.last && !chat.ordered && !chat.last.withoutBrowser && (
                <button className="retry" onClick={() => window.dispatchEvent(new CustomEvent('retry-without-browser', { detail: chat.run }))}>
                  {t('Stop and resume without browser', 'Zatrzymaj i wznów bez przeglądarki', 'Detener y reanudar sin navegador')}
                </button>
              )}
            </div>
          )}
        </div>
        </div>
        {chat.images?.map((path) => <Attachment key={path} path={path} />)}
        {/* pod animacją, bo czat trzyma się dołu i nagłówek bywa już poza ekranem */}
        {generatingImage && (
          <>
            <ImageGeneration />
            <p className="image-status" role="status">{live.now}…{!!chat.images?.length && ` · ${t('ready', 'gotowe', 'listas')}: ${chat.images.length}`}</p>
          </>
        )}
      </div>
    </article>
  );
}

/** Kula ziemska otwiera działającą stronę; adres jest w podpowiedzi. */
export function Web({ url }: { url: string }) {
  return (
    <button className="web" title={`${t('Open', 'Otwórz', 'Abrir')} ${url}`} aria-label={t('Open the site in the browser', 'Otwórz stronę w przeglądarce', 'Abrir el sitio en el navegador')} onClick={() => invoke('open_url', { url })}>
      <svg viewBox="0 0 16 16">
        <circle cx="8" cy="8" r="6.4" />
        <ellipse cx="8" cy="8" rx="2.8" ry="6.4" />
        <path d="M1.6 8h12.8" />
      </svg>
    </button>
  );
}

/** `active`: okno, w którym teraz piszesz; tylko ono łapie upuszczone pliki i bierze klawiaturę. */
type Props = ModeControls & { game?: string; title: React.ReactNode; openMenu: OpenMenu; active: boolean; accounts: Accounts; countLogins: (logins: number) => void; openCard: (kind: Card) => void; dismissReady: () => void; cards: Partial<Record<Card, number>>; closeCard: (kind: Card) => void; project: Project; folders: string[]; hidden: boolean; send: (text: string, images: string[], reply?: Reply) => boolean; select: (name: string) => void; stopAll: () => void; answer: (note: Note, text: string, files?: string[]) => boolean };

/** Domknięcie pętli: po sprawdzeniach i recenzji przyciski do kart wysyłki. Samo nic nie wysyła. */
function Ready({ folder, left, auto, open, close }: { folder: string; left: ('github' | 'cloud')[]; auto?: Host; open: (kind: 'cloud' | Site) => void; close: () => void }) {
  const [has, setHas] = useState<{ github: boolean; cloud: boolean }>();
  // „github” w `left` znaczy wysyłkę kodu, także na GitLaba
  const [site, setSite] = useState<Site>('github');
  const [deploy, setDeploy] = useState(() => !skipsDeploy(folder));
  const card = useRef<HTMLElement>(null);
  useEffect(() => {
    let stale = false;
    const read = async () => {
      const [repo, { config }, lab] = await Promise.all([invoke<string | null>('github', { folder }), invoke<{ config: boolean }>('cloudflare', { folder }), invoke<string | null>('gitlab', { folder })]);
      const site: Site = lab ? 'gitlab' : 'github';
      // push z terminala albo zrobiony przez agenta nie przechodzi przez kartę, więc o tym, czy coś czeka, mówi git
      const waiting = !!(repo || lab) && await invoke<{ files: string[]; blocked: string[]; unpushed: number }>('repo_status', { site, folder }).then(
        // pliki pomocnicze Supabase CLI zmieniają się same i nie są pracą do wysłania
        ({ files, blocked, unpushed }) => unpushed > 0 || [...files, ...blocked].some((path) => !path.startsWith('supabase/.temp/')),
        () => true,
      );
      if (stale) return;
      // przy wdrażaniu po pushu osobny przycisk Cloudflare byłby drugim wdrożeniem tego samego
      const cloud = config && !(auto === 'Cloudflare' && repo);
      // wszystko wysłane: bez skasowania znacznika karta wróciłaby przy następnej edycji pliku
      if ((repo || lab) && !waiting && !(cloud && left.includes('cloud'))) return close();
      setSite(site);
      setHas({ github: waiting, cloud });
    };
    const again = () => void read().catch(() => {});
    again();
    window.addEventListener('focus', again);
    return () => {
      stale = true;
      window.removeEventListener('focus', again);
    };
  }, [folder, auto, left]);
  const rows = left.filter((kind) => has?.[kind]);
  // hosting, który sam wdraża po wysłaniu na GitHuba
  const host = site === 'github' && rows.includes('github') ? auto : undefined;
  useLayoutEffect(() => {
    card.current?.scrollIntoView({ block: 'nearest' });
  }, [rows.length]);
  if (!rows.length) return null;
  return (
    <article className="message" ref={card}>
      <Avatar name="koordo" color="" />
      <div className="body">
        <header>
          <strong>koordo</strong>
        </header>
        <div className="card cloud supabase-card">
          <div className="title">
            {t('Ready to ship', 'Gotowe do wysłania', 'Listo para publicar')}
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>
          {rows.map((kind) => (
            <SupabaseStep
              key={kind}
              pending
              icon={icons.upload}
              title={<><Mark service={kind === 'cloud' ? 'cloudflare' : site} />{kind === 'cloud' ? 'Cloudflare' : site === 'gitlab' ? 'GitLab' : 'GitHub'}</>}
              detail={
                kind === 'cloud' ? t('The site is waiting to be deployed', 'Strona czeka na wdrożenie', 'El sitio está listo para desplegarse')
                  : t('Changes are waiting to be sent', 'Zmiany czekają na wysłanie', 'Los cambios están listos para enviarse')
              }
            >
              <button className="action" onClick={() => open(kind === 'cloud' ? kind : site)}>
                {kind === 'cloud' ? t('Deploy', 'Wdróż', 'Desplegar') : t('Send', 'Wyślij', 'Enviar')}
              </button>
            </SupabaseStep>
          ))}
          {host && <DeployStep host={host} folder={folder} deploy={deploy} change={setDeploy} />}
        </div>
      </div>
    </article>
  );
}

/** Niewysłany tekst okien zamykanych przy zmianie projektu; po powrocie jest z powrotem. */
const unsent: Record<string, string> = {};
// załączniki do niewysłanej wiadomości, z tego samego powodu
const unsentPaths: Record<string, string[]> = {};
const unsentImages: Record<string, string[]> = {};
/** Gotowy, niewysłany tekst w polu wiadomości czatu, którego jeszcze nie otwarto. */
export const prefill = (folder: string, text: string) => void (unsent[folder] = text);

export function Chat({ game, changeMode, handover, title, openMenu, active, accounts, countLogins, openCard, dismissReady, cards, closeCard, project, folders, hidden: away, send, select, stopAll, answer }: Props) {
  const pick = (e: React.SyntheticEvent) => {
    const name = (e.target as Element).closest<HTMLElement>('[data-agent]')?.dataset.agent;
    if (!name) return;
    e.preventDefault();
    select(name);
    input.current?.focus();
  };
  // przez napis, żeby gotowe wiadomości nie rysowały się od nowa, dopóki nic się tu nie zmieniło
  const key = JSON.stringify({
    agents: crew(project),
    projects: folders.map((folder, i) => ({ folder, color: ROLE_COLORS[i % ROLE_COLORS.length] })),
  });
  const known = useMemo(() => JSON.parse(key) as Known, [key]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const draft = drafts[project.config.folder] ?? unsent[project.config.folder] ?? '';
  useEffect(() => void (unsent[project.config.folder] = draft), [project.config.folder, draft]);
  const [references, setReferences] = useState<Record<string, string[]>>({});
  const paths = references[project.config.folder] ?? unsentPaths[project.config.folder] ?? [];
  useEffect(() => void (unsentPaths[project.config.folder] = paths));
  const addPath = (chat: string, ...added: string[]) => {
    setProblem('');
    setReferences((old) => ({ ...old, [chat]: [...new Set([...(old[chat] ?? unsentPaths[chat] ?? []), ...added])] }));
  };
  useEffect(() => {
    if (web || !active) return;
    const unlisten = listen<string>('path-dropped', (e) => {
      if (onCard.current) return;
      dropped.current = true;
      addPath(project.config.folder, e.payload);
    });
    return () => void unlisten.then((stop) => stop());
  }, [project.config.folder, active]);
  const dropped = useRef(false);
  const setDraft = (text: string) => setDrafts((d) => ({ ...d, [project.config.folder]: text }));
  const [attached, setAttached] = useState<Record<string, string[]>>({});
  const images = attached[project.config.folder] ?? unsentImages[project.config.folder] ?? [];
  useEffect(() => void (unsentImages[project.config.folder] = images));
  const setImages = (folder: string, change: (old: string[]) => string[]) => setAttached((a) => ({ ...a, [folder]: change(a[folder] ?? unsentImages[folder] ?? []) }));
  const [problem, setProblem] = useState('');
  // podpowiedzi po „@”: wybór agenta, do którego piszesz
  const [at, setAt] = useState<{ start: number; query: string; index: number } | null>(null);
  const options = at ? project.config.agents.filter((a) => a.name.toLowerCase().startsWith(at.query.toLowerCase())) : [];
  const watch = (value: string, caret: number) => {
    const before = value.slice(0, caret);
    const start = before.lastIndexOf('@');
    const query = before.slice(start + 1);
    const ok = start >= 0 && (start === 0 || /\s/.test(before[start - 1])) && !query.includes('\n') && project.config.agents.some((a) => a.name.toLowerCase().startsWith(query.toLowerCase()));
    setAt(ok ? { start, query, index: 0 } : null);
  };
  const choose = (name: string) => {
    if (!at) return;
    // „@Nick” w środku tekstu zostaje w wiadomości i dopisuje agenta do adresatów
    if (draft.slice(0, at.start).trim()) {
      setDraft(`${draft.slice(0, at.start)}@${name} ${draft.slice(at.start + 1 + at.query.length)}`);
      setAt(null);
      return void input.current?.focus();
    }
    // program sam dopisuje „@nick” do wiadomości, więc wpisany fragment znika
    setDraft(draft.slice(0, at.start) + draft.slice(at.start + 1 + at.query.length));
    select(name);
    setAt(null);
    input.current?.focus();
  };
  const attach = (files: FileList) => {
    if (web) return setProblem(t('Send attachments on the computer.', 'Załączniki wyślij na komputerze.', 'Envía los adjuntos desde el equipo.'));
    const folder = project.config.folder;
    setProblem('');
    for (const file of Array.from(files).filter(isImage)) {
      saveImage(folder, file).then((path) => setImages(folder, (old) => [...old, path]), (error) => setProblem(String(error)));
    }
    input.current?.focus();
  };
  // „+” przed adresatem; okno wyboru może wisieć, gdy zmienisz projekt, więc pamiętamy, dla kogo je otwarto
  const addItems = () => {
    const folder = project.config.folder;
    const done = () => input.current?.focus();
    // obraz z Codeksa zapisuje tylko ktoś, kto może pisać w projekcie
    const painter = project.config.agents.find((a) => engineOf(a) === 'codex' && (project.solo || !readOnly(project.config, a.name)));
    const paint = (source: ImageSource) => {
      if (source === 'codex') select(painter!.name);
      setDraft(imageRequest(source, draft));
      // menu oddaje fokus dopiero po zamknięciu
      setTimeout(done);
    };
    return [
      { label: t('Images, PDFs and other files', 'Obrazy, PDF-y i inne pliki', 'Imágenes, PDF y otros archivos'), onClick: () => {
        setProblem('');
        invoke<[string[], string | null]>('pick_files', { folder })
          .then(([paths, failed]) => (setImages(folder, (old) => [...old, ...paths]), setProblem(failed ?? '')), (error) => setProblem(String(error)))
          .finally(done);
      } },
      { label: t('Folder', 'Folder', 'Carpeta'), onClick: () => {
        setProblem('');
        invoke<string | null>('pick_folder', { share: true }).then((path) => path && addPath(folder, path), (error) => setProblem(String(error))).finally(done);
      } },
      'sep' as const,
      { label: t('Generate an image', 'Wygeneruj obraz', 'Generar una imagen'), children: [
        { label: painter ? 'Codex' : t('Codex (add it to the team)', 'Codex (dodaj go do zespołu)', 'Codex (añádelo al equipo)'), tool: 'codex' as const, disabled: !painter, onClick: () => paint('codex') },
        { label: 'Higgsfield', icon: <Mark service="higgsfield" />, onClick: () => paint('higgsfield') },
        { label: 'ForgeGUI', icon: <Mark service="forgegui" />, onClick: () => paint('forgegui') },
      ] },
    ];
  };
  const [limits, setLimits] = useState<Record<string, number>>({});
  const limit = limits[project.config.folder] ?? PAGE;
  const source = useContext(GallerySource);
  const sourceRef = useRef<HTMLElement>(null);
  const sourceIndex = source ? project.posts.indexOf(source) : -1;
  const visibleCount = sourceIndex < 0 ? limit : Math.max(limit, project.posts.length - sourceIndex);
  const hidden = Math.max(0, project.posts.length - visibleCount);
  const scroll = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const bottom = useRef(true);
  const [unread, setUnread] = useState(0);
  const postCount = useRef(project.posts.length);
  const to = project.selected;
  const [replies, setReplies] = useState<Record<string, Reply | undefined>>({});
  const replying = replies[project.config.folder];
  const setReplying = (reply?: Reply) => setReplies((r) => ({ ...r, [project.config.folder]: reply }));
  // „↩” przy wiadomości; odpowiadając agentowi piszesz od razu do niego
  useEffect(() => {
    const start = (e: Event) => {
      const post = (e as CustomEvent<Post>).detail;
      if (!project.posts.includes(post)) return;
      // ponytail: długa wiadomość idzie do agenta ucięta; podnieść, gdy zacznie brakować
      setReplying({ author: post.author, text: post.text.slice(0, 4000) });
      if (project.config.agents.some((a) => a.name === post.author)) select(post.author);
      input.current?.focus();
    };
    window.addEventListener('reply', start);
    return () => window.removeEventListener('reply', start);
  });
  // „Trzeba się zalogować” stoi tam, gdzie pojawiło się pierwszy raz, więc nie przeskakuje, gdy zamykasz karty
  const notice = useRef(new Map<string, number>());
  const [, moved] = useState(0);
  // projekt nie ruszył przez brak programu: karta przeskakuje na dół, pod błąd
  useEffect(() => {
    const move = () => {
      notice.current.delete(project.config.folder);
      bottom.current = true;
      moved((n) => n + 1);
    };
    window.addEventListener('programs-needed', move);
    return () => window.removeEventListener('programs-needed', move);
  }, [project.config.folder]);
  notice.current.set(project.config.folder, Math.min(notice.current.get(project.config.folder) ?? Infinity, project.posts.length));
  const actions = useActions(project.config.folder, project.ci?.sha);
  // trwające wdrożenie dopisuje się do karty z wysyłką, dopóki nikt nie napisał nic pod nią
  const building = project.ci && (project.auto || !actions.runs.some((run) => live(run) || run.sha === project.ci?.sha)) ? (
    <SupabaseStep
      check={<span className="dots"><i /><i /><i /></span>}
      title={<><Mark service={project.auto ? (project.auto.toLowerCase() as Lowercase<Host>) : 'github'} />{project.auto ?? 'GitHub'}</>}
      detail={<span className="shimmer">{project.auto ? t('Building and deploying…', 'Buduje i wdraża…', 'Compilando y desplegando…') : t('Running its checks…', 'Sprawdza kod…', 'Ejecutando sus comprobaciones…')}</span>}
    />
  ) : undefined;
  const tail = project.posts.slice(hidden).map((post) => milestones(post).length > 0).lastIndexOf(false);
  const sentLast = !!building && project.posts.slice(hidden + tail + 1).some((post) => /^✓ GitHub: /.test(post.text));
  const withCards = (draw: (breaks: Set<number>) => React.ReactNode[]) => {
    // za duży numer (po wyczyszczeniu czatu) i tak ląduje na końcu
    const at = (post: number) => Math.min(project.posts.length - hidden, Math.max(0, post - hidden));
    // miejsce między wiadomościami, godzina (rozstrzyga w tym samym miejscu), karta
    const inserts: [number, number, React.ReactNode][] = [
      ...(web ? [] : [[notice.current.get(project.config.folder)!, 0, <Install key={`in ${project.config.folder}`} folder={project.config.folder} tools={project.config.agents.map(engineOf)} working={working.map((a) => a.name).join()} />] as [number, number, React.ReactNode]]),
      [notice.current.get(project.config.folder)!, 0, <SignIn key={`si ${project.config.folder}`} folder={project.config.folder} open={cards} openCard={openCard} count={countLogins} />],
    ];
    if (!web && enabledEditor(project.config.mcp, 'roblox')) {
      const denied = project.posts.map((post) => !!post.tool && post.text.includes('ROBLOX_LOCAL_FILE_DENIED')).lastIndexOf(true);
      const when = project.posts[denied]?.created ?? 0;
      if (denied >= hidden) inserts.push([denied + 1, 0, <Opened key={`assets ${when} ${project.config.folder}`} value={when}><RobloxAssets folder={project.config.folder} /></Opened>]);
    }
    // karta zostaje tam, gdzie ją otwarto, więc to, co z niej wynika, pojawia się pod nią, a nie nad
    for (const kind of CARDS) {
      const at = cards[kind];
      if (at) inserts.push([placeOf(project.posts, at), at, <Opened key={`${kind} ${at} ${project.config.folder}`} value={at}><ServiceCard kind={kind} project={project} openCard={openCard} close={() => closeCard(kind)} /></Opened>]);
    }
    for (const run of actions.runs) inserts.push([placeOf(project.posts, Date.parse(run.started)), Date.parse(run.started), <Actions key={`run ${run.id}`} run={run} close={() => actions.close(run.id)} />]);
    for (const a of working) {
      const chat = project.chats[a.name];
      inserts.push([pendingIndex(project.posts, chat), Infinity,
        <Pending key={chat.run} folder={project.config.folder} known={known} name={a.name} tool={logoOf(soloAgent(a, chat.last?.solo))} engine={engineOf(a)} color={agentColor(project.config, a.name)} chat={chat} queued={project.queue.filter((o) => o.mine && o.to === a.name).length} />
      ]);
    }
    const out = draw(new Set(inserts.map(([post]) => at(post))));
    // Od końca, żeby wstawienie jednej karty nie przesunęło miejsca następnej.
    for (const [post, , card] of inserts.sort((a, b) => a[0] - b[0] || a[1] - b[1]).reverse()) out.splice(at(post), 0, card);
    return out;
  };
  // indeks ostatniej odpowiedzi każdego agenta
  const lastReply = new Map<string, number>();
  project.posts.forEach((x, i) => x.took !== undefined && lastReply.set(x.author, i));
  const addressed = addressee(project.config.agents, draft);
  const recipient = addressed.to ?? to;
  const busy = project.chats[recipient]?.run !== undefined;
  const waitingForGit = useSyncExternalStore(subscribeBranch, () => waitingForBranch(project.chats[recipient]?.run));
  // kto zaczął wcześniej, stoi wyżej; czas ostatniego komentarza przestawiałby karty w trakcie pracy
  const working = project.config.agents.filter((a) => project.chats[a.name]?.run !== undefined)
    .sort((a, b) => project.chats[a.name].started - project.chats[b.name].started);
  const running = working.length > 0 || project.checking || project.paused;
  const empty = !draft.trim() && !images.length && !paths.length;

  // trzymamy się dołu, dopóki sam nie przewiniesz w górę
  useLayoutEffect(() => {
    bottom.current = true;
    setUnread(0);
    postCount.current = project.posts.length;
  }, [project.config.folder, project.channel]);
  useEffect(() => {
    const added = Math.max(0, project.posts.length - postCount.current);
    postCount.current = project.posts.length;
    if (!added) return;
    if (bottom.current) scroll.current!.scrollTop = scroll.current!.scrollHeight;
    else setUnread((count) => count + added);
  }, [project.posts.length]);
  useLayoutEffect(() => {
    if (bottom.current) scroll.current!.scrollTop = scroll.current!.scrollHeight;
  });
  useLayoutEffect(() => {
    const message = sourceRef.current;
    if (!source || !message) return;
    if (visibleCount > limit) setLimits(old => ({ ...old, [project.config.folder]: visibleCount }));
    bottom.current = false;
    message.tabIndex = -1;
    message.addEventListener('blur', () => message.removeAttribute('tabindex'), { once: true });
    message.focus({ preventScroll: true });
    message.scrollIntoView({ block: 'center', inline: 'nearest' });
  }, [source]);
  const mirror = useRef<HTMLDivElement>(null);
  const chip = useRef<HTMLButtonElement>(null);
  const fit = () => {
    const box = input.current!;
    // tyle miejsca w pierwszym wierszu zajmuje adresat
    if (chip.current) box.parentElement!.style.setProperty('--to', `${chip.current.offsetWidth}px`);
    box.style.height = 'auto';
    // schowany czat (telefon na liście kanałów) mierzy 0 i pole zostałoby bez wysokości
    if (box.scrollHeight) box.style.height = `${Math.min(box.scrollHeight, 200)}px`;
    mirror.current!.scrollTop = box.scrollTop;
  };
  useLayoutEffect(fit, [draft, to, recipient, project.solo]);
  // w węższym oknie tekst zawija się inaczej; sama zmiana wysokości pochodzi stąd, więc jej nie słuchamy
  useEffect(() => {
    let width = 0;
    const watch = new ResizeObserver(([{ contentRect }]) => {
      if (contentRect.width === width) return;
      width = contentRect.width;
      fit();
    });
    watch.observe(input.current!);
    return () => watch.disconnect();
  }, []);
  // na telefonie samo skupienie wysuwa klawiaturę
  useEffect(() => void (!source && active && matchMedia('(pointer: fine)').matches && input.current?.focus()), [to, project.config.folder, active]);
  const submit = () => {
    bottom.current = true;
    if (!send(withPaths(draft, paths), images, replying)) return;
    setReferences((old) => ({ ...old, [project.config.folder]: [] }));
    setReplying();
    setDraft('');
    setImages(project.config.folder, () => []);
  };

  return (
    <main
      hidden={away}
      tabIndex={-1}
      // Esc w czacie robi to samo co przycisk zatrzymania. Najpierw jednak należy do tego, co jest na wierzchu (layers.ts, lista z @, <dialog>),
      // przytrzymany nie przechodzi dalej, a w polu karty tylko z niego wychodzi
      onKeyDown={(e) => {
        const on = e.target as HTMLElement;
        if (e.key !== 'Escape' || e.defaultPrevented || e.repeat || e.nativeEvent.isComposing || on.closest('dialog')) return;
        if (on !== input.current && on.matches('input, textarea, select')) return e.preventDefault(), e.currentTarget.focus();
        if (running) (e.preventDefault(), stopAll());
      }}
      onDrop={(e) => {
        if (!hasFiles(e.dataTransfer)) return;
        // piszesz odpowiedź na karcie pytania: upuszczone gdziekolwiek w tym czacie trafia do niej
        if (e.currentTarget.contains(document.activeElement?.closest('.question') ?? null)) return onCard.drop?.(e);
        e.preventDefault();
        // folder (i każdy plik niebędący obrazkiem) z Eksploratora: ścieżkę odczytuje Rust (drop.rs) i wpisuje do wiadomości
        const others = Array.from(e.dataTransfer.files).filter((file) => !isImage(file));
        // Linux: lista jest pusta, choć pliki są
        if (others.length || !e.dataTransfer.files.length) {
          if (web) setProblem(t('A browser does not know the path of a folder. Type it instead.', 'Przeglądarka nie zna ścieżki folderu. Wpisz ją.', 'El navegador no conoce la ruta de la carpeta. Escríbela.'));
          else {
            dropped.current = false;
            dropPaths(e.dataTransfer.files, true);
            setTimeout(() => dropped.current || setProblem(t('Could not read the path of the dropped item.', 'Nie udało się odczytać ścieżki upuszczonego elementu.', 'No se pudo leer la ruta del elemento soltado.')), 1500);
          }
          input.current?.focus();
        }
        attach(e.dataTransfer.files);
      }}
    >
      <div className="header">{title}</div>
      {unread > 0 && (
        <button
          className="new-messages"
          onClick={() => {
            bottom.current = true;
            setUnread(0);
            scroll.current!.scrollTop = scroll.current!.scrollHeight;
          }}
        >
          {t(`${unread} new messages`, `${unread} nowych wiadomości`, `${unread} mensajes nuevos`)}
          <span>{t('Jump to present', 'Przejdź do najnowszych', 'Ir a lo más reciente')} ↓</span>
        </button>
      )}
      <div
        className="messages"
        ref={scroll}
        // doczytany obraz wydłuża rozmowę, a czat stojący na dole ma na nim zostać
        onLoadCapture={() => bottom.current && (scroll.current!.scrollTop = scroll.current!.scrollHeight)}
        onClick={pick}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && pick(e)}
        onScroll={(e) => {
          const el = e.currentTarget;
          bottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {project.posts.length === 0 && (
          <div className="welcome">
            {!web && mainOf(project.config.folder) === project.config.folder && <Commits folder={project.config.folder} />}
            <h2>{t('Welcome', 'Witaj', 'Te damos la bienvenida')}</h2>
            <p>{t('Write anything. Ideas, tasks and questions find their own channels.', 'Pisz, co chcesz. Pomysły, zadania i pytania same trafią na swoje kanały.', 'Escribe lo que sea. Las ideas, las tareas y las preguntas encuentran su propio canal.')}</p>
          </div>
        )}
        {hidden > 0 && (
          <button className="older" onClick={() => setLimits((l) => ({ ...l, [project.config.folder]: limit + PAGE }))}>
            {t('Show older', 'Pokaż starsze', 'Ver anteriores')} ({hidden})
          </button>
        )}
        {withCards((breaks) => {
          const shown = project.posts.slice(hidden);
          const questions = (post: Post) => (post.asked ?? []).flatMap((id) => project.notes.find((n) => n.id === id) ?? []);
          const groups = stepCards(shown, breaks);
          let grouped = 0;
          return shown.map((post, i) => {
            const end = groups.get(i);
            if (end) grouped = end;
            if (end) return <StepCard key={hidden + i} posts={shown.slice(i, end)} later={shown.slice(end)} live={sentLast && end === shown.length ? building : undefined} />;
            if (i < grouped) return null;
            return (
              // „Ponów” przy ostatniej odpowiedzi każdego agenta (po przerwanej pracy nie ma innego śladu)
              <Fragment key={hidden + i}>
                <Message sourceRef={source === post ? sourceRef : undefined} game={!web && game && !running && !project.queue.length && i === shown.length - 1 && post.took !== undefined && !post.asked?.length && !post.retry && !post.resume && !isFailure(post) ? game : undefined} folder={project.config.folder} post={post} known={known} hide={questions(post).map(askedLine).join('\0') || undefined} after={project.posts[hidden + i - 1]?.author} again={lastReply.get(post.author) === hidden + i} swap={standIns(project, post).map((a) => a.name).join('\n') || undefined} login={signInFor(project, post, accounts)} freePlan={noImagesOnFree(post, accounts)} openMenu={openMenu} />
                {/* pytanie czeka na odpowiedź tu, gdzie zostało zadane; agent rusza dalej dopiero po niej */}
                {questions(post).map((note) => (
                  <div className="ask" key={note.id}>
                    <Answer note={note} answer={answer} folder={project.config.folder} title />
                  </div>
                ))}
              </Fragment>
            );
          });
        })}
        {/* karta Actions mówi to samo dokładniej, ale o wdrożeniu na hosting nie wie nic */}
        {building && !sentLast && (
          <article className="message">
            <Avatar name="koordo" color="" />
            <div className="body">
              <header>
                <strong>koordo</strong>
                <time>{clock(project.ci!.since)}</time>
              </header>
              <div className="card cloud supabase-card step-card">
                <SupabaseStep title={<><Mark service="github" />GitHub</>} detail={t('Code sent', 'Kod wysłany', 'Código enviado')} />
                {building}
              </div>
            </div>
          </article>
        )}
        {project.checking && (
          <article className="message">
            <Avatar name="koordo" color="" />
            <div className="body">
              <header>
                <strong>koordo</strong>
                <time>{clock(project.checking.since)}</time>
              </header>
              <div className="card cloud">
                <Row state="now" text={<>{t('Checking the work of', 'Sprawdzam pracę:', 'Comprobando el trabajo de')} <strong style={{ color: agentColor(project.config, project.checking.job.author) }}>{project.checking.job.author}</strong></>} />
              </div>
            </div>
          </article>
        )}
        {!web && project.ready && project.merge === undefined && !working.length && !project.checking && !project.asking && !project.queue.length && !project.ci && !cards.cloud && !cards.github && !cards.gitlab && (
          <Ready key={`ready ${project.config.folder}`} folder={project.config.folder} left={project.ready} auto={project.auto} open={openCard} close={dismissReady} />
        )}
        {web && project.asking && <p>{t('Choose the review on the computer.', 'Wybierz recenzję na komputerze.', 'Elige la revisión en el equipo.')}</p>}
        {!web && project.unproven && idle(project) && <Unproven folder={project.config.folder} author={project.unproven.author} known={known} />}
        {!web && project.asking && <Review folder={project.config.folder} order={project.asking} known={known} />}
      </div>
      {!web && <GitBar key={project.config.folder} folder={project.config.folder} idle={idle(project)} />}
      {working.length > 1 && <AgentWave agents={working.map((a) => ({ name: a.name, tool: logoOf(soloAgent(a, project.chats[a.name].last?.solo)) }))} logos={LOGOS} />}
      <div className="composer">
        <Attached paths={paths} files={images} problem={problem}
          removePath={(path) => setReferences((old) => ({ ...old, [project.config.folder]: paths.filter((x) => x !== path) }))}
          removeFile={(path) => setImages(project.config.folder, (old) => old.filter((x) => x !== path))} />
        {replying && (
          <div className="replying">
            <Quote reply={replying} known={known} />
            <button title={t('Cancel reply (Esc)', 'Anuluj odpowiedź (Esc)', 'Cancelar respuesta (Esc)')} aria-label={t('Cancel reply', 'Anuluj odpowiedź', 'Cancelar respuesta')} onClick={() => setReplying()}>
              ✕
            </button>
          </div>
        )}
        {at && options.length > 0 && (
          <div className="mention-list" role="listbox" onMouseDown={(e) => e.preventDefault()}>
            {options.map((a, i) => (
              <button key={a.name} role="option" aria-selected={i === at.index} className={i === at.index ? 'on' : ''} onMouseEnter={() => setAt({ ...at, index: i })} onClick={() => choose(a.name)}>
                <Avatar name={a.name} color={agentColor(project.config, a.name)} tool={logoOf(a)} size={22} />
                <b style={{ color: agentColor(project.config, a.name) }}>{a.name}</b>
                <small>{a.role}</small>
              </button>
            ))}
          </div>
        )}
        <div className="field">
          {/* adresat na początku pierwszego wiersza pola; tylko Zespół — w solo wybór agenta zostaje w panelu zespołu i przez „@Imię ” */}
          {recipient && !project.solo && <button type="button" ref={chip} className={busy ? 'to busy' : 'to'} aria-haspopup="menu"
            title={t('Choose agent', 'Wybierz agenta', 'Elegir agente') + ' · @' + recipient}
            style={{ '--color': agentColor(project.config, recipient) } as React.CSSProperties}
            onClick={e => openMenu(e, () => project.config.agents.map(a => ({
              label: a.name, tool: logoOf(a), checked: a.name === recipient, onClick: () => {
                if (addressed.to) setDraft(addressed.text);
                select(a.name);
                input.current?.focus();
              },
            })))}>
            <Nick name={recipient} known={known} at />
            <svg viewBox="0 0 12 12" aria-hidden="true"><path d="m3 5 3 3 3-3" /></svg>
          </button>}
          {/* tekst rysuje podkładka, żeby „@Nick” miał kolor i tło; pole nad nią jest przezroczyste */}
          <div className="mirror" ref={mirror} aria-hidden>
            {marked(project.config, draft).map((x, i) => (x.name ? <mark key={i} style={{ '--color': agentColor(project.config, x.name) } as React.CSSProperties}>{x.text}</mark> : x.text))}
            {'\n'}
          </div>
        <textarea
          ref={input}
          rows={2}
          value={draft}
          title={t('Enter: send, Shift+Enter: new line', 'Enter: wyślij, Shift+Enter: nowa linia', 'Enter: enviar, Shift+Enter: nueva línea')}
          placeholder={
            waitingForGit ? t('Waiting for a Git decision…', 'Czekam na decyzję w sprawie Git…', 'Esperando una decisión de Git…') : busy
              ? t('working… reads it next', 'pracuje… odczyta potem', 'trabajando… lo leerá después')
              : t('Message…', 'Napisz…', 'Mensaje…')
          }
          onChange={(e) => (setDraft(e.target.value), watch(e.target.value, e.target.selectionStart))}
          onBlur={() => setAt(null)}
          onScroll={(e) => {
            mirror.current!.scrollTop = e.currentTarget.scrollTop;
            // adresat odjeżdża razem z pierwszym wierszem
            if (chip.current) chip.current.style.top = `${-e.currentTarget.scrollTop}px`;
          }}
          onPaste={(e) => {
            // gdy w schowku jest też tekst (np. z arkusza), wkleja się tekst
            const text = e.clipboardData.getData('text/plain');
            if (text) {
              const added = pastedPaths(text);
              if (!added.length) return;
              e.preventDefault();
              addPath(project.config.folder, ...added);
              return;
            }
            if (!e.clipboardData.files.length) return;
            e.preventDefault();
            attach(e.clipboardData.files);
          }}
          onKeyDown={(e) => {
            if (at && options.length) {
              const move = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
              if (move) return e.preventDefault(), setAt({ ...at, index: (at.index + move + options.length) % options.length });
              if (e.key === 'Enter' || e.key === 'Tab') return e.preventDefault(), choose(options[at.index].name);
              if (e.key === 'Escape') return e.preventDefault(), setAt(null);
            }
            // Esc najpierw porzuca odpowiedź, dopiero potem zatrzymuje agentów
            if (e.key === 'Escape' && replying) return e.preventDefault(), setReplying();
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            submit();
          }}
        />
        </div>
        <div className="compose-line">
        {!web && (
          <button className="add" title={t('Add files or a folder', 'Dodaj pliki albo folder', 'Añadir archivos o una carpeta')} aria-label={t('Add files or a folder', 'Dodaj pliki albo folder', 'Añadir archivos o una carpeta')} aria-haspopup="menu" onClick={(e) => openMenu(e, addItems)}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
          </button>
        )}
        <WorkMode project={project} accounts={accounts} recipient={recipient}
          openMenu={openMenu} changeMode={changeMode} handover={handover} />
        {running && (
          <button className="send stop" title={t('Stop (Esc)', 'Zatrzymaj (Esc)', 'Parar (Esc)')} aria-label={t('Stop all', 'Zatrzymaj wszystko', 'Parar todo')} onMouseDown={(e) => e.preventDefault()} onClick={stopAll}>
            ■
          </button>
        )}
        {!(running && empty) && (
          <button className="send" title={t('Send', 'Wyślij', 'Enviar')} aria-label={t('Send', 'Wyślij', 'Enviar')} disabled={empty} onMouseDown={(e) => e.preventDefault()} onClick={submit}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" /></svg>
          </button>
        )}
        </div>
      </div>
    </main>
  );
}
