// Okna: fokus zostaje w środku, tło jest zablokowane, a po zamknięciu fokus wraca na swoje miejsce.
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { giveBack } from './layers.ts';

// powiadomienia o czekających agentach i aktualizacje leżą nad oknami i mają działać także przy otwartym oknie
const LIVE = '.notices, .undo, .toasts, .ask-reports, .offline';

const reachable = (box: HTMLElement) =>
  [...box.querySelectorAll<HTMLElement>('button, input, select, textarea, summary, a[href], [tabindex]')].filter((x) =>
    x.tabIndex >= 0 && !x.matches(':disabled') && x.checkVisibility({ visibilityProperty: true })
    // z grupy pól wyboru Tab zna tylko zaznaczone
    && !(x instanceof HTMLInputElement && x.type === 'radio' && !x.checked && [...box.querySelectorAll<HTMLInputElement>('input[type=radio]:checked')].some((y) => y.name === x.name)));

/** Tab z ostatniego elementu wraca na pierwszy, a Shift+Tab odwrotnie. */
function trap(e: React.KeyboardEvent<HTMLElement>) {
  if (e.key !== 'Tab' || e.defaultPrevented) return;
  const all = reachable(e.currentTarget);
  const at = all.indexOf(document.activeElement as HTMLElement);
  if (e.shiftKey ? at > 0 : at >= 0 && at < all.length - 1) return;
  e.preventDefault();
  all.at(e.shiftKey ? -1 : 0)?.focus();
}

/** Tło okna. Samo okno (`role="dialog"` z nazwą) jest w środku. Nie `<dialog>`, bo ten zakryłby i zablokował powiadomienia. */
export function Modal({ close, children }: { /** kliknięcie obok okna */ close?: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [from] = useState(() => document.activeElement);
  const shut = useRef(new Set<Element>());
  // po każdym rysowaniu, bo w tle mogło czegoś przybyć
  useLayoutEffect(() => {
    const block = (element: Element) => {
      if (element.matches(LIVE)) return;
      if (element.matches('.rail') || element.querySelector(LIVE)) return [...element.children].forEach(block);
      element.setAttribute('inert', '');
      shut.current.add(element);
    };
    for (let x = ref.current!.previousElementSibling; x; x = x.previousElementSibling) block(x);
  });
  useLayoutEffect(() => {
    const box = ref.current!;
    if (!box.contains(document.activeElement)) (box.querySelector<HTMLElement>('nav .on') ?? reachable(box)[0])?.focus();
    return () => {
      for (const element of shut.current) element.removeAttribute('inert');
      if (box.contains(document.activeElement) || document.activeElement === document.body) giveBack(from);
    };
  }, []);
  return (
    <div
      className="overlay"
      ref={ref}
      onKeyDown={trap}
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return;
        // klik w tło nie zabiera fokusu
        e.preventDefault();
        close?.();
      }}
    >
      {children}
    </div>
  );
}

const swallow = (e: MouseEvent) => {
  if (e.detail > 1) e.preventDefault(), e.stopPropagation();
};

/** Pytanie przed czymś, czego nie da się cofnąć; otwiera je `box.current.showModal()`. Fokus dostaje bezpieczna odpowiedź. */
export function Confirm({ box, title, children, stay, go, onGo }: { box: React.RefObject<HTMLDialogElement | null>; title: string; children: React.ReactNode; stay: string; go: string; onGo: () => void }) {
  const id = useId();
  const close = () => {
    box.current!.close();
    // znikające okno przepuszcza kliknięcia, więc drugi klik z dwukliku nacisnąłby coś pod nim
    for (const type of ['mousedown', 'click'] as const) {
      window.addEventListener(type, swallow, true);
      setTimeout(() => window.removeEventListener(type, swallow, true), 500);
    }
  };
  const confirm = () => {
    // jedno otwarcie okna to najwyżej jedna zgoda
    if (!box.current!.open) return;
    close();
    onGo();
  };
  return (
    <dialog
      className="confirm"
      ref={box}
      role="alertdialog"
      aria-labelledby={`${id}title`}
      aria-describedby={`${id}text`}
      // <dialog> sam blokuje tło, zamyka się na Esc i oddaje fokus; Tab trzeba zatrzymać w środku, bo wychodzi do okna przeglądarki
      onKeyDown={(e) => {
        trap(e);
        // Esc przytrzymany od okna pod spodem nie odpowiada na pytanie
        if (e.key === 'Escape' && e.repeat) e.preventDefault();
      }}
      onMouseDown={(e) => {
        // tło należy do <dialog>, a treść do <div>
        if (e.target !== e.currentTarget) return;
        // klik w tło nie zabiera fokusu
        e.preventDefault();
        // drugi klik z dwukliku, który otworzył okno, trafia już w tło i go nie zamyka
        if (e.detail < 2) close();
      }}
    >
      <div>
        <h2 id={`${id}title`}>{title}</h2>
        <div id={`${id}text`}>{children}</div>
        <div className="buttons">
          {/* pierwszy w kolejności, więc po otwarciu dostaje fokus */}
          <button type="button" onClick={close}>{stay}</button>
          <button type="button" className="destroy" onClick={confirm}>{go}</button>
        </div>
      </div>
    </dialog>
  );
}
