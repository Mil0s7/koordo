// Esc należy do tego, co leży na wierzchu: menu, okna albo karty. Dopiero bez nich trafia do czatu, gdzie zatrzymuje agentów.
import { useEffect, useRef } from 'react';

type Key = Pick<KeyboardEvent, 'key' | 'repeat' | 'isComposing' | 'preventDefault' | 'stopImmediatePropagation'>;
const layers: symbol[] = [];

/** Dokłada warstwę na wierzch; zwraca jej obsługę klawisza i zdjęcie. */
export function openLayer(close: () => void, dialogOpen = () => false) {
  const id = Symbol();
  layers.push(id);
  return {
    key(e: Key) {
      // systemowe okno (<dialog>) leży nad wszystkim i zamyka się samo
      if (e.key !== 'Escape' || e.isComposing || layers.at(-1) !== id || dialogOpen()) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      // przytrzymany klawisz zamyka jedną warstwę, a nie wszystkie po kolei
      if (!e.repeat) close();
    },
    remove: () => void layers.splice(layers.indexOf(id), 1),
  };
}

/** Zamyka klawiszem Esc, także gdy fokus został pod spodem. */
export function useLayer(close: () => void) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    const layer = openLayer(() => latest.current(), () => !!document.querySelector('dialog[open]'));
    // w fazie przechwytywania, zanim klawisz dostanie czat
    window.addEventListener('keydown', layer.key, true);
    return () => {
      window.removeEventListener('keydown', layer.key, true);
      layer.remove();
    };
  }, []);
}

/** To samo dla warstwy, która nie ma własnego komponentu. */
export const Layer = ({ close }: { close: () => void }) => (useLayer(close), null);

/** Oddaje fokus temu, co otworzyło warstwę. Element narysowany w międzyczasie od nowa poznajemy po `id`. */
export function giveBack(from: Element | null) {
  const to = from?.isConnected ? from : from?.id ? document.getElementById(from.id) : null;
  (to as HTMLElement | null)?.focus({ preventScroll: true });
}
