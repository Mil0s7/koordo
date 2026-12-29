// Menu pod prawym klikiem jak na Discordzie, z podmenu i (dla modeli) szukaniem.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Avatar } from './Chat.tsx';
import { t } from './i18n.ts';
import { useLayer } from './layers.ts';
import type { Tool } from './state.ts';

export type Item =
  | 'sep'
  | {
      label: string;
      onClick?: () => void;
      color?: string;
      checked?: boolean;
      /** kliknięcie nie zamyka menu; przy `custom` dotyczy też wpisanej wartości */
      keep?: boolean;
      /** logo narzędzia przed napisem */
      tool?: Tool;
      /** ikona przed napisem */
      icon?: React.ReactNode;
      /** wybrana pozycja listy, w której wybiera się jedną: podświetlony wiersz zamiast ptaszka */
      current?: boolean;
      disabled?: boolean;
      children?: Item[];
      /** rząd obrazków zamiast napisu, np. układ okien; `label` opisuje cały rząd */
      choices?: { label: string; icon: React.ReactNode; on: boolean; onClick: () => void }[];
      /** podmenu z polem szukania; wartość to „użyj tego, co wpisane” */
      custom?: (typed: string) => void;
    };

/** `anchor`: pole, pod którym lista się otwiera; gdy się nie mieści, idzie nad nie. `custom`: jak w pozycji menu, dodaje szukanie. */
export type MenuState = { x: number; y: number; items: () => Item[]; anchor?: { top: number; width: number }; custom?: (typed: string) => void };

function List({ items, close, custom, keep }: { items: Item[]; close: () => void; custom?: (typed: string) => void; keep?: boolean }) {
  // po napisie, nie po numerze: w otwartym menu pozycji może przybyć lub ubyć
  const [open, setOpen] = useState<string>();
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
          ) : item.choices ? (
            <div key={i} className="menu-choices" role="group" aria-label={item.label} onMouseEnter={() => setOpen(undefined)}>
              {item.choices.map((c) => (
                <button key={c.label} className={c.on ? 'on' : undefined} title={c.label} aria-label={c.label} aria-pressed={c.on} onClick={c.onClick}>
                  {c.icon}
                </button>
              ))}
            </div>
          ) : (
            <div key={i} className="menu-row" onMouseEnter={() => setOpen(item.label)}>
              <button
                disabled={item.disabled}
                aria-current={item.current || undefined}
                className={item.color ? 'danger' : undefined}
                style={{ color: item.color, '--danger': item.color } as React.CSSProperties}
                onClick={() => {
                  if (item.children) return setOpen(item.label);
                  item.onClick?.();
                  if (!item.keep) close();
                }}
              >
                {item.checked !== undefined && <span className={item.checked ? 'check on' : 'check'} />}
                {item.icon}
                {item.tool && <Avatar name="" color="" tool={item.tool} size={20} />}
                <span className="label">{item.label}</span>
                {item.children && <span className="arrow">›</span>}
              </button>
              {item.children && open === item.label && <Sub item={item} close={close} />}
            </div>
          ),
        )}
      </div>
      {custom && typed.trim() && (
        <button onClick={() => (custom(typed.trim()), keep ? setTyped('') : close())}>{t('use', 'użyj', 'usar')} „{typed.trim()}”</button>
      )}
    </>
  );
}

/** Przesuwa menu, żeby nie wychodziło poza okno. Lista przy polu staje po stronie, gdzie jest więcej miejsca, i w razie potrzeby się skraca. */
function useInside(ref: React.RefObject<HTMLDivElement | null>, above?: number) {
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.style.translate = '';
    element.style.maxHeight = '';
    // na telefonie podmenu jest w środku menu, więc nie ma czego przesuwać
    if (getComputedStyle(element).position === 'static') return;
    // animacja otwierania zaczyna kilka pikseli niżej, a liczy się miejsce docelowe
    const shift = new DOMMatrix(getComputedStyle(element).transform).m42;
    const measure = () => {
      const { top, bottom, right, height } = element.getBoundingClientRect();
      return { top: top - shift, bottom: bottom - shift, right, height };
    };
    let box = measure();
    const below = window.innerHeight - 8 - box.top;
    const up = above !== undefined && box.height > below && above - 12 > below;
    // skracać można tylko listę z przewijaniem; zwykłe menu ucięłoby podmenu
    if (above !== undefined && element.querySelector(':scope > .menu-scroll')) {
      element.style.maxHeight = `${up ? above - 12 : below}px`;
      box = measure();
    }
    const dx = Math.min(0, window.innerWidth - 8 - box.right);
    const dy = Math.max(8 - box.top, up ? above - 4 - box.bottom : Math.min(0, window.innerHeight - 8 - box.bottom));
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
      <List items={item.children!} close={close} custom={item.custom} keep={item.keep} />
    </div>
  );
}

export function Menu({ menu, close }: { menu: MenuState; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useInside(ref, menu.anchor?.top);
  useLayer(close);
  useEffect(() => {
    const outside = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && close();
    window.addEventListener('mousedown', outside);
    return () => window.removeEventListener('mousedown', outside);
  }, [close]);
  return (
    <div ref={ref} className="menu" style={{ left: menu.x, top: menu.y, minWidth: menu.anchor?.width }}>
      <List items={menu.items()} close={close} custom={menu.custom} />
    </div>
  );
}
