// Czat w galerii starterów: wybrane AI z tego komputera doradza, który zestaw wziąć. Rozmowa żyje tyle co okno.
import { listen } from '@tauri-apps/api/event';
import { useEffect, useRef } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { t } from './i18n.ts';
import { invoke } from './invoke.ts';
import { Layer } from './layers.ts';
import { Avatar } from './Chat.tsx';
import { under, type MenuState } from './Menu.tsx';
import { modelItems } from './pickers.ts';
import { advisorPrompt, answerOf, type Line } from './state/advisor.ts';
import { STARTERS, type Starter } from './state/starters.ts';
import * as s from './state.ts';
import { nextRun } from './useWork.ts';

export type Talk = { open?: boolean; agent?: s.Agent; session?: string; run?: number; draft: string; posts: Line[] };
export type AdvisorProps = { talk: Talk; setTalk: React.Dispatch<React.SetStateAction<Talk>>; accounts: s.Accounts; team?: s.Config; openMenu: (menu: MenuState) => void };

const SAVED = 'koordo.advisor';
const plain = (tool: s.Tool, model = ''): s.Agent => ({ name: s.TITLES[tool], tool, model, effort: '', role: '' });

/** Ostatnio wybrane AI, potem ktoś z zespołu, a na końcu pierwsze zalogowane. */
function firstAgent(accounts: s.Accounts, team?: s.Config): s.Agent | undefined {
  const ready = (tool: s.Tool) => !!accounts[tool]?.loggedIn;
  try {
    const { tool, model } = JSON.parse(localStorage.getItem(SAVED) ?? '{}') as Partial<s.Agent>;
    if (tool && ready(tool)) return plain(tool, model);
  } catch { /* uszkodzony zapis: wybieramy od nowa */ }
  const mate = team?.agents.find((a) => ready(a.tool));
  if (mate) return plain(mate.tool, mate.model);
  const tool = s.TOOLS.find(ready);
  return tool && plain(tool);
}

export function Advisor({ talk, setTalk, accounts, team, openMenu, seen, show }: AdvisorProps & { seen?: Starter; show: (starter: Starter) => void }) {
  const change = (next: Partial<Talk>) => setTalk((now) => ({ ...now, ...next }));
  const { posts, draft, run } = talk;
  const agent = talk.agent ?? firstAgent(accounts, team);
  const toggle = useRef<HTMLButtonElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const running = useRef(run);
  running.current = run;

  useEffect(() => {
    const unlisten = listen<s.AgentEvent>('agent', ({ payload: event }) => {
      if (event.run !== running.current) return;
      setTalk((now) => {
        if (event.kind === 'session') return { ...now, session: event.data };
        if (event.kind === 'text') return { ...now, posts: answerOf(now.posts, event.data) };
        // po błędzie nie wiadomo, co AI zapamiętało, więc następna wiadomość niesie całą rozmowę
        if (event.kind === 'error') return { ...now, session: undefined, posts: [...now.posts, { error: true, text: event.data }] };
        if (event.kind === 'done') return { ...now, run: undefined };
        return now;
      });
    });
    return () => {
      void unlisten.then((off) => off());
      stop();
    };
  }, []);
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }); }, [posts.length, run, talk.open]);

  const stop = () => {
    if (running.current === undefined) return;
    void invoke('stop', { ids: [running.current] });
    change({ run: undefined, session: undefined });
  };
  const pick = (next: s.Agent) => {
    localStorage.setItem(SAVED, JSON.stringify({ tool: next.tool, model: next.model }));
    change({ agent: next, session: undefined });
  };
  const send = async () => {
    const text = draft.trim();
    if (!text || !agent || run !== undefined) return;
    const id = nextRun();
    running.current = id;
    change({ draft: '', run: id, agent, posts: [...posts, { me: true, text }] });
    try {
      // własny pusty folder: projektu jeszcze nie ma, a cudzych plików doradca nie potrzebuje
      const { path } = await invoke<{ path: string }>('list_dirs', { path: '' });
      if (running.current !== id) return;
      await invoke('send', {
        run: id, folder: `${path.replace(/[\\/]+$/, '')}/.koordo/advisor`, agent, readOnly: true, session: talk.session ?? null, mcp: ['!context7', '!browser'], dirs: [],
        instructions: t(
          'You advise which project starter to choose, before any project exists. Only talk: do not read or write files, run commands or use tools.',
          'Doradzasz, który starter projektu wybrać, zanim projekt powstanie. Tylko rozmawiaj: nie czytaj ani nie zapisuj plików, nie uruchamiaj poleceń i nie używaj narzędzi.',
          'Aconsejas qué plantilla elegir antes de que exista el proyecto. Solo conversa: no leas ni escribas archivos, no ejecutes comandos ni uses herramientas.'),
        prompt: advisorPrompt(text, talk.session ? undefined : posts, seen),
      });
    } catch (error) {
      setTalk((now) => (now.run === id ? { ...now, run: undefined, session: undefined, posts: [...now.posts, { error: true, text: String(error) }] } : now));
    }
  };
  const close = () => (change({ open: false }), requestAnimationFrame(() => toggle.current?.focus()));
  const name = t('Ask AI', 'Zapytaj AI', 'Preguntar a la IA');

  if (!talk.open) {
    return (
      <button type="button" className="advisor-open" ref={toggle} onClick={() => change({ open: true })}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H10l-4 4v-4H4z" /></svg>
        {name}
      </button>
    );
  }
  const arrow = <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>;
  return (
    <section className="advisor" aria-label={name}>
      <Layer close={close} />
      <div className="advisor-top">
        {agent ? (
          <>
            <button type="button" className="pick-field" disabled={run !== undefined} aria-haspopup="listbox" aria-label={`AI: ${s.TITLES[agent.tool]}`} onClick={(e) => openMenu({
              ...under(e.currentTarget), list: true,
              items: () => s.TOOLS.filter((tool) => accounts[tool]?.loggedIn).map((tool) => ({ label: s.TITLES[tool], tool, checked: tool === agent.tool, onClick: () => tool !== agent.tool && pick(plain(tool)) })),
            })}>
              <Avatar name="" color="" tool={agent.tool} size={24} />
              <span>{s.TITLES[agent.tool]}</span>
              {arrow}
            </button>
            <button type="button" className="pick-field" disabled={run !== undefined} aria-haspopup="listbox" aria-label={`Model: ${s.modelLabel(accounts, agent) || t('default', 'domyślny', 'predeterminado')}`} onClick={(e) => openMenu({
              ...under(e.currentTarget), list: true, items: () => modelItems(accounts, agent, (model) => pick(plain(agent.tool, model))),
            })}>
              <span>{s.modelLabel(accounts, agent) || t('default', 'domyślny', 'predeterminado')}</span>
              {arrow}
            </button>
          </>
        ) : <b>{name}</b>}
        <button type="button" className="x" aria-label={t('Close chat', 'Zamknij czat', 'Cerrar chat')} onClick={close}>
          <svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
      <div className="advisor-log" role="log" tabIndex={0} aria-label={t('Conversation', 'Rozmowa', 'Conversación')} ref={log}>
        {!posts.length && <p className="hint">{agent
          ? t('Say what you want to build. I will suggest starters that fit.', 'Napisz, co chcesz zbudować. Podpowiem pasujące startery.', 'Di qué quieres crear. Te sugeriré plantillas adecuadas.')
          : t('No AI is signed in on this computer. Sign in to one in Settings.', 'Żadne AI nie jest zalogowane na tym komputerze. Zaloguj się w Ustawieniach.', 'Ninguna IA tiene sesión iniciada en este equipo. Inicia sesión en Ajustes.')}</p>}
        {posts.map((post, i) => post.me ? <p className="mine" key={i}>{post.text}</p> : post.error ? <p className="error" role="alert" key={i}>{post.text}</p> : (
          <div className="text" key={i}>
            <Markdown remarkPlugins={[remarkGfm]} components={{
              // odnośnik nie może wyprowadzić okna z aplikacji, a obrazek sięgać do sieci
              a: ({ href, children }) => <span title={href}>{children}</span>,
              img: ({ alt }) => <span>{alt}</span>,
              code: ({ children }) => {
                const starter = STARTERS.find((x) => x.id === String(children));
                return starter ? <button type="button" className="advisor-pick" onClick={() => show(starter)}>{starter.name}</button> : <code>{children}</code>;
              },
            }}>{post.text}</Markdown>
          </div>
        ))}
        {run !== undefined && <p className="hint" role="status">{t('Thinking…', 'Myślę…', 'Pensando…')}</p>}
      </div>
      <div className="advisor-write">
        <textarea autoFocus rows={2} disabled={!agent} value={draft} aria-label={t('Message', 'Wiadomość', 'Mensaje')} placeholder={t('e.g. a shop with mugs, card payments', 'np. sklep z kubkami i płatność kartą', 'p. ej. una tienda de tazas con pago con tarjeta')}
          onChange={(e) => change({ draft: e.target.value })}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), void send()); }} />
        {run !== undefined
          ? <button type="button" aria-label={t('Stop', 'Zatrzymaj', 'Detener')} onClick={stop}><svg viewBox="0 0 24 24"><path d="M8 8h8v8H8z" /></svg></button>
          : <button type="button" aria-label={t('Send', 'Wyślij', 'Enviar')} disabled={!agent || !draft.trim()} onClick={() => void send()}><svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6" /></svg></button>}
      </div>
    </section>
  );
}
