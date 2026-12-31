import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { Avatar } from './Chat.tsx';
import { t } from './i18n.ts';
import { parseUsage, TITLES, until, windowName, type Limit, type Tool, type Usage as Data } from './state.ts';

const tone = (pct: number) => (pct >= 90 ? 'var(--red)' : pct >= 70 ? 'var(--yellow)' : 'var(--green)');

/** Karta ma stać przy ikonie, nad którą jesteś, a nie zawsze w tym samym miejscu. */
const nearIcon = (e: React.SyntheticEvent<HTMLElement>) =>
  e.currentTarget.style.setProperty('--below', `${window.innerHeight - e.currentTarget.getBoundingClientRect().bottom}px`);

/** „Okno 5 godzin”, „Okno 7 dni”. */
const windowTitle = (minutes: number) =>
  minutes >= 1440 ? t(`${Math.round(minutes / 1440)}-day window`, `Okno ${Math.round(minutes / 1440)} dni`, `ventana de ${Math.round(minutes / 1440)} días`) : t(`${Math.round(minutes / 60)}-hour window`, `Okno ${Math.round(minutes / 60)} godzin`, `ventana de ${Math.round(minutes / 60)} horas`);

/** Paski okien limitu; te same na karcie przy pierścieniu i w ustawieniach przy agentach. */
export const Bars = ({ limits }: { limits: Limit[] }) =>
  limits.map((l, i) => (
    <div key={`${l.group} ${l.minutes}`}>
      {l.group && l.group !== limits[i - 1]?.group && <b className="limit-group">{l.group}</b>}
      <span>
        {/* ile zużyto, nie ile zostało (ChatGPT pokazuje odwrotnie), więc słowo przy liczbie */}
        {windowTitle(l.minutes)} <b style={{ color: tone(l.pct) }}>{Math.round(l.pct)}% {t('used', 'zużyte', 'usado')}</b>
      </span>
      <div className="bar" role="meter" aria-label={[l.group, windowTitle(l.minutes)].filter(Boolean).join(', ')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(l.pct)}>
        <i style={{ width: `${Math.min(100, l.pct)}%`, background: tone(l.pct) }} />
      </div>
      <small>{l.resets > Date.now() ? `${t('resets in', 'reset za', 'se reinicia en')} ${until(l.resets, Date.now())}` : t('reset', 'zresetowane', 'reiniciado')}</small>
    </div>
  ));

/** Świeże limity: co pół minuty i zaraz po zmianie `running`. Przed pierwszą odpowiedzią `undefined`. */
export function useUsage(running: number) {
  const [usage, setUsage] = useState<Data[]>();

  // co pół minuty i zaraz po tym, jak któryś agent skończy
  useEffect(() => {
    const read = () => invoke<[string, string, string, string]>('usage').then((files) => setUsage(parseUsage(files, Date.now())));
    read();
    const timer = setInterval(read, 30_000);
    return () => clearInterval(timer);
  }, [running]);
  return usage;
}

/** Agenci, których limity w ogóle znamy; reszta nigdy nie ma pierścienia. */
const WITH_LIMITS: Tool[] = ['claude', 'codex', 'opencode', 'agy'];
const HIDDEN = 'koordo.hiddenLimits';
const hidden = (): string[] => (localStorage.getItem(HIDDEN) ?? '').split(',').filter(Boolean);

/** Limity agenta w ustawieniach; gdy powinny być, a ich nie ma, mówi to wprost. */
export function AgentLimits({ tool, usage }: { tool: Tool; usage?: Data[] }) {
  const limits = usage?.find((u) => u.tool === tool)?.limits;
  if (limits) return <Bars limits={limits} />;
  return usage && WITH_LIMITS.includes(tool) ? <small>{t('No limit data', 'Brak danych o limitach', 'Sin datos de límites')}</small> : null;
}

/** Ukryte pierścienie, te same w pasku i w ustawieniach. */
function useHidden() {
  const [list, setList] = useState(hidden);
  useEffect(() => {
    const read = () => setList(hidden());
    window.addEventListener('limits-shown', read);
    return () => window.removeEventListener('limits-shown', read);
  }, []);
  return list;
}

/** Czy pierścień agenta stoi w lewym dolnym rogu okna. */
export function LimitSwitch({ tool }: { tool: Tool }) {
  const list = useHidden();
  if (!WITH_LIMITS.includes(tool)) return null;
  const change = (on: boolean) => {
    localStorage.setItem(HIDDEN, [...list.filter((id) => id !== tool), ...(on ? [] : [tool])].join());
    window.dispatchEvent(new Event('limits-shown'));
  };
  return (
    <label className="mcp limit-switch">
      {t('Show in the lower left corner', 'Pokaż w lewym dolnym rogu', 'Mostrar en la esquina inferior izquierda')}
      <input type="checkbox" role="switch" checked={!list.includes(tool)} onChange={(e) => change(e.target.checked)} />
    </label>
  );
}

/** Limity w lewym dolnym rogu: pierścień pokazuje najpełniejsze okno, najechanie wszystkie. */
export function Usage({ running }: { running: number }) {
  const off = useHidden();
  const usage = (useUsage(running) ?? []).filter((u) => !off.includes(u.tool));

  return (
    <div className="usage">
      {usage.map(({ tool, limits }) => {
        const top = limits.reduce((a, l) => (l.pct > a.pct ? l : a));
        return (
          <div className="limit" key={tool} tabIndex={0} onMouseEnter={nearIcon} onFocus={nearIcon} onClick={(e) => e.currentTarget.focus()} aria-label={`${TITLES[tool]}: ${Math.round(top.pct)}% ${t('of the window', 'okna', 'de la ventana')} ${windowName(top.minutes)}${top.group ? ` (${top.group})` : ''}`}>
            <span className="ring" style={{ background: `conic-gradient(${tone(top.pct)} ${top.pct}%, var(--active) 0)` }}>
              <Avatar name={TITLES[tool]} color="#94959c" tool={tool} size={24} />
            </span>
            <small style={{ color: tone(top.pct) }}>{Math.round(top.pct)}%</small>
            <div className="limit-card">
              <strong>{TITLES[tool]}</strong>
              <Bars limits={limits} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
