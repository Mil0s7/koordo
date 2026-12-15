// Menu pod prawym klikiem jak na Discordzie, z podmenu i (dla modeli) szukaniem.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Avatar } from './Chat.tsx';
import { t } from './i18n.ts';
import type { Tool } from './state.ts';

export type Item =
  | 'sep'
  | {
      label: string;
      onClick?: () => void;
      color?: string;
      checked?: boolean;
      /** można zaznaczyć kilka, więc kliknięcie nie zamyka menu */
      keep?: boolean;
      /** logo narzędzia przed napisem */
      tool?: Tool;
      disabled?: boolean;
      children?: Item[];
      /** podmenu z polem szukania; wartość to „użyj tego, co wpisane” */
      custom?: (typed: string) => void;
    };

/** `anchor`: pole, pod którym lista się otwiera; gdy się nie mieści, idzie nad nie. */
export type MenuState = { x: number; y: number; items: () => Item[]; anchor?: { top: number; width: number } };

function List({ items, close, custom }: { items: Item[]; close: () => void; custom?: (typed: string) => void }) {
  const [open, setOpen] = useState<number>();
  const [typed, setTyped] = useState('');
  const filter = typed.trim().toLowerCase();
  // ponytail: najwyżej 200 pozycji naraz; reszta wychodzi z szukania
  const shown = custom
    ? items.filter((i) => i !== 'sep' && i.label.toLowerCase().includes(filter)).slice(0, 200)
    : items;
  return (
    <>
      {custom && <input className="menu-search" autoFocus placeholder={t('search…', 'szukaj…', 'buscar…')} value={typed} onChange={(e) => setTyped(e.target.value)} />}
      <div className={custom ? 'menu-scroll' : undefined}>
        {shown.map((item, i) =>
          item === 'sep' ? (
            <hr key={i} />
          ) : (
            <div key={i} className="menu-row" onMouseEnter={() => setOpen(i)}>
              <button
                disabled={item.disabled}
                className={item.color ? 'danger' : undefined}
                style={{ color: item.color, '--danger': item.color } as React.CSSProperties}
                onClick={() => {
                  if (item.children) return setOpen(i);
                  item.onClick?.();
                  if (!item.keep) close();
                }}
              >
                {item.checked !== undefined && <span className={item.checked ? 'check on' : 'check'} />}
                {item.tool && <Avatar name="" color="" tool={item.tool} size={20} />}
                <span className="label">{item.label}</span>
                {item.children && <span className="arrow">›</span>}
              </button>
              {item.children && open === i && <Sub item={item} close={close} />}
            </div>
          ),
        )}
      </div>
      {custom && typed.trim() && (
        <button onClick={() => (custom(typed.trim()), close())}>{t('use', 'użyj', 'usar')} „{typed.trim()}”</button>
      )}
    </>
  );
}

/** Przesuwa menu, żeby nie wychodziło poza okno. */
function useInside(ref: React.RefObject<HTMLDivElement | null>, above?: number) {
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.style.translate = '';
    // na telefonie podmenu jest w środku menu, więc nie ma czego przesuwać
    if (getComputedStyle(element).position === 'static') return;
    const box = element.getBoundingClientRect();
    const dx = Math.min(0, window.innerWidth - 8 - box.right);
    const over = window.innerHeight - 8 - box.bottom;
    const dy = over >= 0 ? 0 : above === undefined ? over : above - 4 - box.bottom;
    element.style.translate = `${dx}px ${dy}px`;
  });
}

function Sub({ item, close }: { item: Exclude<Item, 'sep'>; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState(false);
  useLayoutEffect(() => {
    const parent = ref.current?.parentElement?.getBoundingClientRect();
    if (parent && parent.right + ref.current!.offsetWidth > window.innerWidth) setLeft(true);
  }, []);
  useInside(ref);
  return (
    <div ref={ref} className={left ? 'menu sub left' : 'menu sub'}>
      <List items={item.children!} close={close} custom={item.custom} />
    </div>
  );
}

export function Menu({ menu, close }: { menu: MenuState; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useInside(ref, menu.anchor?.top);
  useEffect(() => {
    const outside = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && close();
    const escape = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('mousedown', outside);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('mousedown', outside);
      window.removeEventListener('keydown', escape);
    };
  }, [close]);
  return (
    <div ref={ref} className="menu" style={{ left: menu.x, top: menu.y, minWidth: menu.anchor?.width }}>
      <List items={menu.items()} close={close} />
    </div>
  );
}
