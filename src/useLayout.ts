import { useEffect, useState } from 'react';
import * as s from './state.ts';

/** Stan zapamiętany w przeglądarce jako JSON. */
function useSaved<T>(key: string, empty: T) {
  const [value, set] = useState<T>(() => JSON.parse(localStorage.getItem(key) ?? JSON.stringify(empty)) as T);
  useEffect(() => localStorage.setItem(key, JSON.stringify(value)), [value]);
  return [value, set] as const;
}

/** Rozmieszczenie okna: szerokości paneli, schowane panele i ułożenie rozmów obok siebie. */
export function useLayout() {
  const [width, setRawWidth] = useState(() => Number(localStorage.getItem('channels')) || 240);
  const setWidth = (next: number) => {
    setRawWidth(next);
    localStorage.setItem('channels', String(next));
  };
  // panele schowane przyciskami w rogach czatu
  const [hidden, setHidden] = useSaved<string[]>('hidden-sides', []);
  // rozmowy schowane krzyżykiem: pracują dalej, ale nie zajmują miejsca
  const [folded, setFolded] = useSaved<string[]>('folded-chats', []);
  const [layout, setLayout] = useState<s.Layout>(() => s.LAYOUTS.find((x) => x === localStorage.getItem('chat-layout')) ?? 'auto');
  useEffect(() => localStorage.setItem('chat-layout', layout), [layout]);
  // miejsca okien ustawione przeciąganiem (foldery rozmów)
  const [order, setOrder] = useSaved<string[]>('chat-order', []);
  // rozmiary okien po przeciągnięciu granicy, osobno dla układu i liczby okien, oraz szerokość panelu zespołu
  const [sizes, setSizes] = useSaved<Record<string, s.Sizes>>('chat-sizes', {});
  const [teamWidth, setTeamWidth] = useState(() => Number(localStorage.getItem('team-width')) || undefined);
  useEffect(() => localStorage.setItem('team-width', String(teamWidth ?? '')), [teamWidth]);
  return { width, setWidth, hidden, setHidden, folded, setFolded, layout, setLayout, order, setOrder, sizes, setSizes, teamWidth, setTeamWidth };
}

export type WindowLayout = ReturnType<typeof useLayout>;
