import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import claude from './logos/claude.svg';
import openai from './logos/openai.svg';
import opencode from './logos/opencode.svg';
import { agentColor, duration, type Chat as AgentChat, type Post, type Project, type Tool } from './state.ts';

// Znaki należą do właścicieli i służą tylko do pokazania, które narzędzie odpowiada.
const LOGOS: Record<Tool, string> = { claude, codex: openai, opencode };

export function Avatar({ name, color, tool, size = 40 }: { name: string; color: string; tool?: Tool; size?: number }) {
  return (
    <span className={`avatar ${tool ?? ''}`} style={{ width: size, height: size, fontSize: size / 2, background: tool ? undefined : `color-mix(in srgb, ${color} 55%, #1a1a1e)` }}>
      {tool ? <img src={LOGOS[tool]} alt="" /> : name.slice(0, 1).toUpperCase()}
    </span>
  );
}

const CHANNEL_NOTES: Record<string, string> = {
  budowa: 'Tu będzie pętla plan → kod → testy → poprawki (krok 2 i 3).',
  decyzje: 'Tu zespół będzie czekał na Twoją odpowiedź (krok 3).',
};

/** Tyle ostatnich wiadomości jest w oknie; starsze dochodzą na żądanie. */
const PAGE = 100;

// memo: gotowa wiadomość się nie zmienia, więc pisanie nie formatuje markdowna od nowa
const Message = memo(function Message({ post }: { post: Post }) {
  return (
    <article className="message">
      <Avatar name={post.author} color={post.color} tool={post.tool} />
      <div className="body">
        <header>
          <strong style={{ color: post.color }}>{post.author}</strong>
          <time>
            {post.time}
            {post.took !== undefined && ` · po ${duration(post.took)}`}
          </time>
        </header>
        <div className="text">
          <Markdown
            remarkPlugins={[remarkGfm]}
            components={{
              // odnośniki nie mogą wyprowadzić okna z aplikacji, a obrazki sięgać do sieci
              a: ({ href, children }) => <a title={href} onClick={(e) => e.preventDefault()} href={href}>{children}</a>,
              img: ({ alt }) => <span>{alt}</span>,
            }}
          >
            {post.text}
          </Markdown>
        </div>
      </div>
    </article>
  );
});

/** Odpowiedź w budowie, w miejscu, w którym się pojawi: kto pracuje, jak długo i co już zrobił. */
function Pending({ name, tool, color, chat }: { name: string; tool: Tool; color: string; chat: AgentChat }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  const done = chat.steps.slice(0, -1).slice(-4);
  return (
    <article className="message pending" style={{ '--role': color } as React.CSSProperties}>
      <span className="pulse">
        <Avatar name={name} color={color} tool={tool} />
      </span>
      <div className="body">
        <header>
          <strong style={{ color }}>{name}</strong>
          <time>{duration(Math.max(0, Math.floor((now - chat.started) / 1000)))}</time>
        </header>
        <div className="card">
          {done.map((step, i) => (
            <div className="step done" key={chat.steps.length - done.length + i}>
              <svg viewBox="0 0 16 16"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
              <span>{step}</span>
            </div>
          ))}
          <div className="step now">
            <span className="dots"><i /><i /><i /></span>
            <span className="shimmer">{chat.steps.at(-1) ?? 'Myśli…'}</span>
          </div>
        </div>
      </div>
    </article>
  );
}

type Props = { project: Project; send: (text: string) => boolean; stopAll: () => void };

export function Chat({ project, send, stopAll }: Props) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const draft = drafts[project.config.folder] ?? '';
  const setDraft = (text: string) => setDrafts((d) => ({ ...d, [project.config.folder]: text }));
  const [limits, setLimits] = useState<Record<string, number>>({});
  const limit = limits[project.config.folder] ?? PAGE;
  const hidden = Math.max(0, project.posts.length - limit);
  const scroll = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const bottom = useRef(true);
  const enabled = project.channel === 'pomysły';
  const to = project.selected;
  const busy = project.chats[to]?.run !== undefined;
  const working = project.config.agents.filter((a) => project.chats[a.name]?.run !== undefined);

  // trzymamy się dołu, dopóki sam nie przewiniesz w górę
  useLayoutEffect(() => {
    bottom.current = true;
  }, [project.config.folder, project.channel]);
  useLayoutEffect(() => {
    if (bottom.current) scroll.current!.scrollTop = scroll.current!.scrollHeight;
  });
  useLayoutEffect(() => {
    const box = input.current!;
    box.style.height = 'auto';
    box.style.height = `${Math.min(box.scrollHeight, 200)}px`;
  }, [draft]);
  useEffect(() => input.current?.focus(), [to, project.config.folder]);

  return (
    <main>
      <div className="header">
        <span className="hash">#</span>
        {project.channel}
      </div>
      <div
        className="messages"
        ref={scroll}
        onScroll={(e) => {
          const el = e.currentTarget;
          bottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {!enabled && <Message post={{ author: 'mysl', color: '#94959c', text: CHANNEL_NOTES[project.channel], time: '' }} />}
        {enabled && project.posts.length === 0 && (
          <Message post={{ author: 'mysl', color: '#94959c', text: 'Napisz, co chcesz zbudować.', time: '' }} />
        )}
        {enabled && hidden > 0 && (
          <button className="older" onClick={() => setLimits((l) => ({ ...l, [project.config.folder]: limit + PAGE }))}>
            Pokaż starsze ({hidden})
          </button>
        )}
        {enabled && project.posts.slice(hidden).map((post, i) => <Message key={hidden + i} post={post} />)}
        {enabled &&
          working.map((a) => (
            <Pending key={a.name} name={a.name} tool={a.tool} color={agentColor(project.config, a.name)} chat={project.chats[a.name]} />
          ))}
      </div>
      <div className="composer">
        <textarea
          ref={input}
          rows={1}
          value={draft}
          disabled={!enabled}
          placeholder={
            !enabled ? 'Ten kanał jeszcze nie działa.' : busy ? `${to} pracuje… możesz wybrać kogoś innego po prawej` : `Napisz do: ${to}  (Shift+Enter: nowa linia)`
          }
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            bottom.current = true;
            if (send(draft.trim())) setDraft('');
          }}
        />
        {working.length > 0 && (
          <button className="stop" onClick={stopAll}>
            ■ Stop wszystko
          </button>
        )}
      </div>
    </main>
  );
}
