import { useLayoutEffect, useRef } from 'react';
import { t } from './i18n.ts';
import type { Logo } from './state.ts';

// Ruch na wzór Agent Wave Loader (Robert Wang, 21st.dev), napisany od nowa bez Tailwinda.

/** Kolory znaków; bez wpisu zostaje kolor tekstu, bo białe logo zniknęłoby na jasnym tle. */
const COLORS: Partial<Record<Logo, string>> = { claude: '#d97757', qwen: '#7d7bff' };
/** Kolorowe obrazki: maska zostawiłaby z nich jeden kształt. */
const PICTURES: Logo[] = ['agy', 'llamacpp', 'deepseek', 'minimax', 'gemini', 'mistral', 'meta', 'nvidia', 'hunyuan', 'longcat', 'stepfun'];

const SIZE = 16;
const GAP = SIZE * 1.87;
/** Czas na jedno logo: najpierw postój nad nim, potem skok do następnego. */
const STEP = 340;
const REST = 0.42;
/** Cisza po ostatnim logo. */
const PAUSE = 1000;

function play(root: HTMLElement): Animation[] {
  const marks = [...root.querySelectorAll<HTMLElement>('.wave-mark')];
  const dot = root.querySelector<HTMLElement>('.wave-dot')!;
  const count = marks.length;
  const duration = count * STEP + PAUSE;
  const timing = { duration, iterations: Infinity };
  const path: Keyframe[] = [];
  const tail: Keyframe[] = [];
  for (let i = 0; i <= count * 24; i++) {
    const at = i / 24;
    const mark = Math.min(count - 1, Math.floor(at));
    const jump = Math.max(0, (at - mark - REST) / (1 - REST));
    const offset = (at * STEP) / duration;
    const opacity = i === 0 ? 0 : mark === count - 1 ? Math.max(0, 1 - jump * 2) : 1;
    path.push({ offset, opacity, transform: `translate(${(mark + jump) * GAP}px, ${-SIZE * 4.6 * jump * (1 - jump)}px)` });
    tail.push({ offset, opacity: Math.max(0, Math.min(1, jump * 6, (1 - jump) * 6)), transform: `rotate(${Math.atan2(-SIZE * 4.6 * (1 - 2 * jump), GAP)}rad)` });
  }
  path.push({ offset: 1, opacity: 0, transform: path.at(-1)!.transform });
  tail.push({ offset: 1, opacity: 0, transform: tail.at(-1)!.transform });
  const down = { opacity: 0.4, transform: 'none', filter: 'drop-shadow(0 0 0 transparent)' };
  return [
    dot.animate(path, timing),
    dot.firstElementChild!.animate(tail, timing),
    ...marks.map((mark, i) => {
      const up = { opacity: 1, transform: `translateY(${-SIZE * 0.28}px) scale(1.08)`, filter: `drop-shadow(0 ${SIZE * 0.16}px ${SIZE * 0.26}px color-mix(in srgb, ${mark.dataset.glow} 16%, transparent))` };
      const at = (part: number) => ((i + part) * STEP) / duration;
      return mark.animate([
        { offset: 0, ...down },
        { offset: at(i ? -0.12 : 0.01), ...down, easing: 'ease-out' },
        { offset: at(0.22), ...up },
        { offset: at(REST), ...up, easing: 'ease-in-out' },
        { offset: at(1.05), ...down },
        { offset: 1, ...down },
      ], timing);
    }),
  ];
}

/** Kilku agentów pracuje naraz: kropka przeskakuje po ich znakach, a każdy unosi się, gdy nad nim staje. */
export function AgentWave({ agents, logos }: { agents: { name: string; tool: Logo }[]; logos: Record<Logo, string> }) {
  const root = useRef<HTMLDivElement>(null);
  const names = agents.map((a) => a.name).join(', ');
  useLayoutEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const running = play(root.current!);
    return () => running.forEach((x) => x.cancel());
  }, [names]);
  return (
    <div className="wave" role="status" title={names}>
      <div className="wave-marks" ref={root} aria-hidden="true">
        {agents.map(({ name, tool }) => {
          const color = COLORS[tool] ?? 'var(--strong)';
          const image = `url("${logos[tool]}")`;
          return (
            <span className="wave-mark" key={name} data-glow={color}>
              <i style={PICTURES.includes(tool) ? { backgroundImage: image } : { backgroundColor: color, maskImage: image }} />
            </span>
          );
        })}
        <span className="wave-dot"><i /></span>
      </div>
      <span>{t(`${agents.length} agents working`, `Pracuje ${agents.length} agentów`, `${agents.length} agentes trabajando`)}</span>
    </div>
  );
}
