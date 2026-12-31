/** Ile rozmów mieści się obok siebie. */
export const MAX_CHATS = 4;

/** Układ rozmów obok siebie; `auto` dobiera go do ich liczby. */
export const LAYOUTS = ['auto', 'rows', 'cols', 'grid', 'main'] as const;
export type Layout = (typeof LAYOUTS)[number];

/** Rozmowy w kolejności ustawionej przeciąganiem; nieprzestawiane zostają na końcu, po numerach. */
export const placeChats = (order: string[], chats: string[]) => {
  const rank = (dir: string) => (order.includes(dir) ? order.indexOf(dir) : order.length);
  return [...chats].sort((a, b) => rank(a) - rank(b));
};

/** Zostawia na ekranie jedną rozmowę projektu, a resztę chowa; schowane w innych projektach się nie zmieniają. */
export const onlyChat = (folded: string[], chats: string[], open: string) => [...folded.filter((dir) => !chats.includes(dir)), ...chats.filter((dir) => dir !== open)];

/** Zamienia miejscami dwie rozmowy projektu; kolejność w innych projektach zostaje. */
export const swapChats = (order: string[], chats: string[], a: string, b: string) => [
  ...order.filter((dir) => !chats.includes(dir)),
  ...placeChats(order, chats).map((dir) => (dir === a ? b : dir === b ? a : dir)),
];

/** Klasy siatki i miejsca okien: które jest pierwsze i ostatnie, które dotyka lewej krawędzi, które zaokrąglonego lewego dolnego rogu, a które prawego górnego z przyciskami. */
export function arrange(layout: Layout, count: number) {
  const shape = layout !== 'auto' ? layout : count < 3 ? 'cols' : count === 3 ? 'main' : 'grid';
  const corner = shape === 'rows' || count < 2 ? 0 : shape === 'cols' ? count - 1 : 1;
  const left = (i: number) => i === 0 || shape === 'rows' || (shape === 'grid' && i % 2 === 0);
  const bottom = shape === 'rows' ? count - 1 : shape === 'grid' ? (count - 1) - ((count - 1) % 2) : 0;
  return { grid: `${shape}${layout === 'auto' ? ' auto' : ''}`, pane: (i: number) => `${i === 0 ? ' first' : ''}${i === count - 1 ? ' last' : ''}${left(i) ? ' at-left' : ''}${i === bottom ? ' bottom-left' : ''}${i === corner ? ' top-right' : ''}` };
}

/** Udziały kolumn i wierszy siatki rozmów; w układzie z dużym oknem wiersze dzielą tylko prawą kolumnę. */
export type Sizes = { cols: number[]; rows: number[] };

export function evenSizes(layout: Layout, count: number): Sizes {
  const { grid } = arrange(layout, count);
  const same = (n: number) => Array<number>(n).fill(1);
  if (count < 2) return { cols: [1], rows: [1] };
  if (grid.startsWith('cols')) return { cols: same(count), rows: [1] };
  if (grid.startsWith('rows')) return { cols: [1], rows: same(count) };
  if (grid.startsWith('grid')) return { cols: same(2), rows: same(Math.ceil(count / 2)) };
  return { cols: layout === 'auto' ? [1, 1] : [2, 1], rows: same(count - 1) };
}

/** Przesuwa granicę za `index` do miejsca `at` (0–1 całości); obaj sąsiedzi zachowują co najmniej `min` całości, a reszta się nie rusza. */
export function slide(sizes: number[], index: number, at: number, min: number): number[] {
  const whole = sizes.reduce((a, b) => a + b, 0);
  const before = sizes.slice(0, index).reduce((a, b) => a + b, 0);
  const pair = sizes[index] + sizes[index + 1];
  const least = Math.min(min * whole, pair / 2);
  const first = Math.min(pair - least, Math.max(least, at * whole - before));
  return sizes.map((size, i) => (i === index ? first : i === index + 1 ? pair - first : size));
}
