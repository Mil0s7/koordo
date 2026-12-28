import { createContext, useContext, useLayoutEffect, useRef, type ReactNode } from 'react';
import { clock } from './state.ts';

/** Kiedy otwarto kartę w czacie; w oknie MCP nie ma godziny. */
export const Opened = createContext(0);

export function CardHeader() {
  const at = useContext(Opened);
  return (
    <header>
      <strong>koordo</strong>
      {at > 0 && <time>{clock(at)}</time>}
    </header>
  );
}

export function IntegrationCard({ children, className = '' }: { children: ReactNode; className?: string }) {
  const rows = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const content = rows.current!;
    const viewport = content.parentElement!;
    const chat = content.closest<HTMLElement>('.messages');
    content.closest('article')?.scrollIntoView({ block: 'nearest' });

    // Mierzymy naturalną wysokość wierszy niezależnie od trwającego przejścia.
    const measure = () => {
      viewport.style.height = content.getBoundingClientRect().height + 'px';
    };
    measure();
    const size = new ResizeObserver(measure);
    size.observe(content);

    // Podążaj za kartą tylko wtedy, gdy użytkownik czyta koniec rozmowy.
    let pinned = false;
    const track = () => {
      pinned = !!chat && chat.scrollHeight - chat.scrollTop - chat.clientHeight < 40;
    };
    track();
    chat?.addEventListener('scroll', track);
    const follow = new ResizeObserver(() => {
      if (chat && pinned) chat.scrollTop = chat.scrollHeight;
    });
    follow.observe(viewport);
    return () => {
      size.disconnect();
      follow.disconnect();
      chat?.removeEventListener('scroll', track);
    };
  }, []);

  return (
    <div className={`card cloud ${className}`}>
      <div className="integration-viewport">
        <div className="integration-rows" ref={rows}>{children}</div>
      </div>
    </div>
  );
}
