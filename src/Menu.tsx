// Menu pod prawym klikiem jak na Discordzie, z podmenu i (dla modeli) szukaniem.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Avatar } from './Chat.tsx';
import { t } from './i18n.ts';
import { giveBack, useLayer } from './layers.ts';
import type { Tool } from './state.ts';

export type Item =
  | 'sep'
  | {
      label: string;
      /** dodatkowe słowa, po których znajduje ją szukanie */
      find?: string;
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

/** `anchor`: pole, pod którym menu się otwiera; gdy się nie mieści, idzie nad nie. `list`: pole wyboru wartości, a nie menu poleceń. `custom`: jak w pozycji menu, dodaje szukanie. `search`: samo szukanie, bez wpisywania własnej wartości. */
export type MenuState = { x: number; y: number; items: () => Item[]; anchor?: { top: number; width: number }; list?: boolean; search?: boolean; custom?: (typed: string) => void };

/** „sao” znajduje „São”, a „wlochy” „Włochy”. */
const plain = (text: string) => text.toLowerCase().replaceAll('ł', 'l').normalize('NFD').replace(/\p{M}/gu, '');

/** Miejsce menu przy elemencie, który je otwiera. */
export const under = (element: Element) => {
  const { left, top, bottom, width } = element.getBoundingClientRect();
  return { x: left, y: bottom + 4, anchor: { top, width } };
};

const narrow = () => window.matchMedia('(max-width: 700px)').matches;

/** Klawiatura jednego poziomu menu; Enter i spacja to zwykłe kliknięcie, a Esc obsługuje layers.ts. `left`: podmenu otwarte po lewej, więc wraca się z niego strzałką w prawo. */
function keys(e: React.KeyboardEvent<HTMLElement>, close: () => void, back?: () => void, left?: boolean) {
  // klawisz z menu nie jest skrótem okna ani czatu pod spodem
  e.stopPropagation();
  if (e.nativeEvent.isComposing) return;
  // Tab wychodzi z menu: fokus wraca na przycisk, a przeglądarka przenosi go dalej
  if (e.key === 'Tab') return close();
  // Enter przytrzymany od otwarcia menu nie wybiera od razu pierwszej pozycji
  if (e.key === 'Enter' && e.repeat) return e.preventDefault();
  const box = e.currentTarget;
  const on = document.activeElement as HTMLElement;
  const search = [...box.querySelectorAll<HTMLInputElement>('.menu-search')].find((x) => x.closest('.menu') === box);
  const all = [...box.querySelectorAll<HTMLElement>('button:not(:disabled)')].filter((x) => x.closest('.menu') === box);
  const at = all.indexOf(on);
  const go = (i: number) => (e.preventDefault(), all.at(i % all.length)?.focus());
  const typing = on === search;
  const row = on.closest('.menu-choices');
  if (e.key === 'ArrowDown') return go(at + 1);
  if (e.key === 'ArrowUp') return search && at === 0 ? (e.preventDefault(), search.focus()) : go(at < 0 ? -1 : at - 1);
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    const right = e.key === 'ArrowRight';
    // w polu szukania strzałka najpierw przesuwa kursor po tekście
    if (typing && (right ? search!.selectionStart! < search!.value.length : search!.selectionEnd)) return;
    if (row) return go(at + (right ? 1 : -1));
    e.preventDefault();
    // przytrzymana strzałka nie wchodzi do podmenu i nie wychodzi z niego na zmianę
    if (e.repeat) return;
    if (back && right === !!left) return back();
    // strona podmenu zależy od miejsca w oknie, więc z menu głównego wchodzi każda z dwóch strzałek
    return on.ariaHasPopup && !typing ? on.click() : undefined;
  }
  if (typing) return void (e.key === 'Enter' && (e.preventDefault(), box.querySelector<HTMLElement>('.first')?.click()));
  if (e.key === 'Home') return go(0);
  if (e.key === 'End') return go(-1);
  if (e.key.length > 1 || e.key === ' ' || e.ctrlKey || e.altKey || e.metaKey) return;
  // litera: w liście z szukaniem trafia do pola, w zwykłej przechodzi do następnej pozycji na tę literę
  if (search) return search.focus();
  const next = [...all.slice(at + 1), ...all.slice(0, at + 1)].find((x) => x.querySelector('.label')?.textContent.toLowerCase().startsWith(e.key.toLowerCase()));
  if (next) go(all.indexOf(next));
}

/** Fokus po otwarciu: wybrana pozycja listy, a w menu pierwsza. Tam, gdzie się szuka, dostaje go pole. */
function enter(box: HTMLElement) {
  const chosen = box.querySelector<HTMLElement>('[aria-selected=true], [aria-current]');
  const search = box.querySelector<HTMLElement>('.menu-search');
  if (search) return search.focus(), chosen?.scrollIntoView({ block: 'nearest' });
  (chosen ?? box.querySelector<HTMLElement>('button:not(:disabled)') ?? box).focus({ preventScroll: !chosen });
}

/** `done`: przed poleceniem, które zamyka menu, oddaje fokus przyciskowi, żeby okno otwarte przez polecenie wiedziało, dokąd ma wrócić. */
function List({ items, close, done, custom, search = !!custom, keep, list, label }: { items: Item[]; close: () => void; done: () => void; custom?: (typed: string) => void; search?: boolean; keep?: boolean; list?: boolean; label?: string }) {
  // po napisie, nie po numerze: w otwartym menu pozycji może przybyć lub ubyć. `keys`: otwarte z klawiatury, więc fokus wchodzi do środka
  const [open, setOpen] = useState<{ label: string; row: HTMLElement; keys: boolean }>();
  const id = useId();
  const [typed, setTyped] = useState('');
  const filter = plain(typed.trim());
  // ponytail: najwyżej 200 pozycji naraz; reszta wychodzi z szukania
  const shown = search
    ? items.filter((i) => i !== 'sep' && plain(`${i.label} ${i.find ?? ''}`).includes(filter)).slice(0, 200)
    : items;
  // lista samych wyborów jednej wartości; przełączniki wśród poleceń zostają przełącznikami
  const one = items.every((i) => i !== 'sep' && i.checked !== undefined);
  const kind = (item: Exclude<Item, 'sep'>) => {
    const on = item.checked ?? item.current;
    if (list || search) return { role: 'option', 'aria-selected': !!on };
    return on === undefined || item.children ? { role: 'menuitem' } : { role: one || item.current !== undefined ? 'menuitemradio' : 'menuitemcheckbox', 'aria-checked': on };
  };
  // Enter w polu szukania wybiera podświetloną, pierwszą pozycję
  const first = filter ? shown.findIndex((i) => i !== 'sep' && !i.disabled) : -1;
  return (
    <>
      {search && <input className="menu-search" autoFocus role="combobox" aria-expanded aria-autocomplete="list" aria-controls={id} aria-activedescendant={first < 0 ? undefined : `${id}-${first}`} aria-label={`${t('Search', 'Szukaj', 'Buscar')}${label ? `: ${label}` : ''}`} placeholder={t('search…', 'szukaj…', 'buscar…')} value={typed} onChange={(e) => setTyped(e.target.value)} />}
      <div id={id} className={search ? 'menu-scroll' : undefined} role={list || search ? 'listbox' : 'menu'} aria-label={label} aria-multiselectable={(list && items.some((i) => i !== 'sep' && i.keep)) || undefined}>
        {shown.map((item, i) =>
          item === 'sep' ? (
            <hr key={i} />
          ) : item.choices ? (
            <div key={i} className="menu-choices" role="group" aria-label={item.label} onMouseEnter={() => setOpen(undefined)}>
              {item.choices.map((c) => (
                <button key={c.label} type="button" tabIndex={-1} role="menuitemradio" className={c.on ? 'on' : undefined} title={c.label} aria-label={c.label} aria-checked={c.on} onClick={c.onClick}>
                  {c.icon}
                </button>
              ))}
            </div>
          ) : (
            <div
              key={i}
              className="menu-row"
              role="none"
              // fokus idzie za kursorem, więc podświetlona jest zawsze jedna pozycja; pisania w polu szukania nie przerywa
              onMouseEnter={(e) => {
                if (!search) e.currentTarget.querySelector('button')?.focus({ preventScroll: true });
                setOpen({ label: item.label, row: e.currentTarget, keys: false });
              }}
              onFocus={() => setOpen((now) => (now?.label === item.label ? now : undefined))}
            >
              <button
                type="button"
                tabIndex={-1}
                id={`${id}-${i}`}
                {...kind(item)}
                aria-haspopup={item.children && (item.custom ? 'listbox' : 'menu')}
                aria-expanded={item.children && open?.label === item.label}
                disabled={item.disabled}
                aria-current={item.current || undefined}
                className={[item.color && 'danger', i === first && 'first'].filter(Boolean).join(' ') || undefined}
                style={{ color: item.color, '--danger': item.color } as React.CSSProperties}
                onClick={(e) => {
                  if (item.children) return setOpen({ label: item.label, row: e.currentTarget.parentElement!, keys: e.detail === 0 });
                  if (!item.keep) done();
                  item.onClick?.();
                  if (!item.keep) close();
                }}
              >
                {item.checked !== undefined && <span className={item.checked ? 'check on' : 'check'} aria-hidden="true" />}
                {item.icon}
                {item.tool && <Avatar name="" color="" tool={item.tool} size={20} />}
                <span className="label">{item.label}</span>
                {item.children && <span className="arrow" aria-hidden="true">›</span>}
              </button>
              {item.children && open?.label === item.label && (
                <Sub item={item} row={open.row} keys={open.keys} close={close} done={done} back={() => (open.row.querySelector('button')?.focus(), setOpen(undefined))} />
              )}
            </div>
          ),
        )}
      </div>
      {search && !custom && !shown.length && <small className="menu-none" role="status">{t('No results', 'Brak wyników', 'Sin resultados')}</small>}
      {custom && typed.trim() && (
        <button type="button" tabIndex={-1} className={first < 0 ? 'first' : undefined} onClick={() => (keep || done(), custom(typed.trim()), keep ? setTyped('') : close())}>{t('use', 'użyj', 'usar')} „{typed.trim()}”</button>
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
      // lista nad polem trzyma wysokość, więc szukanie nie odsuwa jej od pola
      if (up) element.style.minHeight = `${box.height}px`;
    }
    const dx = Math.min(0, window.innerWidth - 8 - box.right);
    const dy = Math.max(8 - box.top, up ? above - 4 - box.bottom : Math.min(0, window.innerHeight - 8 - box.bottom));
    element.style.translate = `${dx}px ${dy}px`;
  });
}

/** Podmenu stoi obok menu, a nie w nim: długie menu może się przewijać i niczego nie ucina. Na wąskim ekranie rozwija się pod pozycją. */
function Sub({ item, row, keys: byKeys, close, done, back }: { item: Exclude<Item, 'sep'>; row: HTMLElement; keys: boolean; close: () => void; done: () => void; back: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [inline] = useState(narrow);
  const left = useRef(false);
  useLayoutEffect(() => {
    if (inline) return;
    const at = row.getBoundingClientRect();
    const { style, offsetWidth } = ref.current!;
    const right = at.right + 4 + offsetWidth <= window.innerWidth - 8;
    left.current = !right;
    style.left = `${right ? at.right + 4 : Math.max(8, at.left - 4 - offsetWidth)}px`;
    style.top = `${at.top - 7}px`;
  });
  useInside(ref);
  useEffect(() => void ((byKeys || item.custom) && enter(ref.current!)), [byKeys]);
  const box = (
    <div ref={ref} className="menu sub" tabIndex={-1} onKeyDown={(e) => keys(e, close, back, left.current)}>
      <List items={item.children!} close={close} done={done} custom={item.custom} keep={item.keep} label={item.label} />
    </div>
  );
  return inline ? box : createPortal(box, row.closest('.menus')!);
}

export function Menu({ menu, close }: { menu: MenuState; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const all = useRef<HTMLDivElement>(null);
  const [from] = useState(() => document.activeElement);
  const button = from?.matches('[aria-haspopup]') ? from : undefined;
  const latest = useRef(close);
  latest.current = close;
  useInside(ref, menu.anchor?.top);
  useLayer(close);
  useLayoutEffect(() => {
    const box = all.current!;
    button?.setAttribute('aria-expanded', 'true');
    enter(ref.current!);
    const outside = (e: MouseEvent) => {
      if (box.contains(e.target as Node)) return;
      // drugie kliknięcie w ten sam przycisk zamyka menu, zamiast otworzyć je od nowa
      if (e.button === 0 && button?.contains(e.target as Node)) {
        if (e.type === 'click') (e.stopPropagation(), latest.current());
      } else if (e.type === 'mousedown') latest.current();
    };
    window.addEventListener('mousedown', outside);
    window.addEventListener('click', outside, true);
    return () => {
      window.removeEventListener('mousedown', outside);
      window.removeEventListener('click', outside, true);
      button?.setAttribute('aria-expanded', 'false');
      // polecenie mogło już przenieść fokus tam, gdzie trzeba
      if (box.contains(document.activeElement) || document.activeElement === document.body) giveBack(from);
    };
  }, []);
  return (
    <div className="menus" ref={all}>
      <div ref={ref} className="menu" tabIndex={-1} style={{ left: menu.x, top: menu.y, minWidth: menu.anchor?.width }} onKeyDown={(e) => keys(e, close)}>
        <List items={menu.items()} close={close} done={() => giveBack(from)} custom={menu.custom} search={menu.search} list={menu.list} label={button ? button.getAttribute('aria-label') ?? button.textContent ?? undefined : t('Options', 'Opcje', 'Opciones')} />
      </div>
    </div>
  );
}
