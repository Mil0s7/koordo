// Ustawienia → Zużycie i koszt: ile tokenów dziennie, którym modelem i ile to warte według cennika API.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { Avatar } from './Chat.tsx';
import { lang, t } from './i18n.ts';
import { clock, spendingDays, spendingModels, TITLES, tokensOf, type SpendingModel, type SpendingRow } from './state.ts';

const count = (n: number) => new Intl.NumberFormat(lang, { notation: 'compact', maximumFractionDigits: 1 }).format(n);
const money = (usd: number): string => (usd > 0 && usd < 0.01 ? `< ${money(0.01)}` : new Intl.NumberFormat(lang, { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol' }).format(usd));
/** Lokalny model bywa podany całą ścieżką do pliku. */
const short = (model: string) => model.split(/[\\/]/).pop()!.replace(/\.gguf$/i, '');
/** Dzień albo, w widoku „Dziś”, godzina. */
const date = (day: string) => day.includes('T') ? `${clock(new Date(`${day}:00`).getTime())}–${clock(new Date(`${day}:59`).getTime())}` : new Date(`${day}T12:00`).toLocaleDateString(lang, { weekday: 'short', day: 'numeric', month: 'long' });

/** Przełącznik kilku krótkich opcji w jednym rzędzie. */
export function Pick<T extends string | number>({ label, value, options, set, disabled }: { label: string; disabled?: boolean; value: T; options: [T, string][]; set: (next: T) => void }) {
  return (
    <div className="choices" role="group" aria-label={label}>
      {options.map(([id, name]) => <button key={id} disabled={disabled} aria-pressed={id === value} onClick={() => set(id)}>{name}</button>)}
    </div>
  );
}

/** Podpis pod słupkiem: co szósta godzina, każdy dzień tygodnia albo co siódmy dzień. */
function axis(day: string, i: number, length: number) {
  if (length === 1) return i % 6 === 0 && clock(new Date(`${day}:00`).getTime());
  const at = new Date(`${day}T12:00`);
  if (length === 7) return at.toLocaleDateString(lang, { weekday: 'short' });
  return (length - 1 - i) % 7 === 0 && at.toLocaleDateString(lang, { day: 'numeric', month: 'short' });
}

/** Zarys tego, na co czekamy: kwot, słupków i modeli. Resztę strony widać od razu. */
const bone = (width: number | string, height: number) => <span className="bone" style={{ width, height }} />;
const boneBars = (length: number) =>
  Array.from({ length }, (_, i) => <span key={i}><i style={{ height: `${30 + 28 * Math.sin(i / 2.4) + 22 * Math.sin(i / 1.1) ** 2}%`, animationDelay: `${(i * 1.8) / length}s` }} /></span>);
const boneModels = [46, 34, 40].map((width) => (
  <div className="model" key={width}>
    <span className="bone round" />
    <div>{bone(`${width}%`, 14)}{bone('100%', 4)}{bone(`${width + 25}%`, 12)}</div>
    <div>{bone(64, 14)}{bone(32, 12)}</div>
  </div>
));

export function Spending() {
  const [length, setLength] = useState(30);
  const [unit, setUnit] = useState<'cost' | 'tokens'>('cost');
  const [picked, setPicked] = useState<string>();
  const [data, setData] = useState<{ rows: SpendingRow[]; prices: boolean }>();
  const [error, setError] = useState('');
  useEffect(() => {
    invoke<{ rows: SpendingRow[]; prices: boolean }>('spending').then(setData, (e) => setError(String(e)));
  }, []);
  if (error) return <p className="note">{error}</p>;

  const loading = !data;
  const { rows, prices } = data ?? { rows: [], prices: true };
  const days = spendingDays(rows, Date.now(), length);
  // bez cen zostają same tokeny
  const by = prices ? unit : 'tokens';
  const show = (value: { tokens: number; cost: number }) => (by === 'cost' ? money(value.cost) : count(value.tokens));
  const top = Math.max(...days.map((d) => d[by]));
  const day = days.find((d) => d.day === picked);
  const shown = day ? [day] : days;
  const total = { tokens: shown.reduce((sum, d) => sum + d.tokens, 0), cost: shown.reduce((sum, d) => sum + d.cost, 0) };
  const amount = (m: SpendingModel) => (by === 'cost' ? m.cost ?? 0 : tokensOf(m));
  const models = spendingModels(shown.flatMap((d) => d.models)).sort((a, b) => amount(b) - amount(a) || tokensOf(b) - tokensOf(a));
  const tokens = t('tokens', 'tokenów', 'tokens');
  return (
    <div className={loading ? 'spending loading' : 'spending'} aria-busy={loading}>
      <div className="filters">
        <Pick label={t('Period', 'Okres', 'Período')} value={length} set={(n) => (setLength(n), setPicked(undefined))} options={[[1, t('Today', 'Dziś', 'Hoy')], [7, t('7 days', '7 dni', '7 días')], [30, t('30 days', '30 dni', '30 días')]]} />
        {prices && <Pick label={t('Show', 'Pokaż', 'Mostrar')} value={unit} set={setUnit} options={[['cost', t('Cost', 'Koszt', 'Coste')], ['tokens', t('Tokens', 'Tokeny', 'Tokens')]]} />}
      </div>
      <div className="total" aria-live="polite">
        <div>
          <small>{day ? date(day.day) : length === 1 ? t('Today', 'Dziś', 'Hoy') : length === 7 ? t('Last 7 days', 'Ostatnie 7 dni', 'Últimos 7 días') : t('Last 30 days', 'Ostatnie 30 dni', 'Últimos 30 días')}</small>
          {loading ? <span role="status" aria-label={t('Counting…', 'Liczę…', 'Calculando…')}>{bone(170, 32)}</span> : <b>{show(total)}</b>}
          {loading ? bone(120, 12) : <small>{by === 'cost' ? `${count(total.tokens)} ${tokens}` : prices ? money(total.cost) : tokens}</small>}
        </div>
        {day && <button className="act" onClick={() => setPicked(undefined)}>{length === 1 ? t('Show whole day', 'Pokaż cały dzień', 'Mostrar todo el día') : t('Show whole period', 'Pokaż cały okres', 'Mostrar todo el período')}</button>}
      </div>
      {loading || top > 0 ? (
        <>
          <div className={day ? 'days picked' : 'days'}>
            {!loading && <small>{show({ tokens: top, cost: top })}</small>}
            {loading ? boneBars(days.length) : days.map((d, i) => (
              <button key={d.day} aria-pressed={d.day === picked} aria-label={`${date(d.day)}: ${show(d)}`} onClick={() => setPicked(d.day === picked ? undefined : d.day)}>
                <i style={{ height: `${(d[by] / top) * 100}%`, minHeight: d.tokens ? 2 : 0 }} />
                <span className={i < days.length / 2 ? 'day-tip' : 'day-tip left'}>
                  <b>{show(d)}</b>
                  <small>{date(d.day)}</small>
                </span>
              </button>
            ))}
          </div>
          <div className="axis" aria-hidden="true">
            {days.map((d, i) => <small key={d.day}>{axis(d.day, i, length)}</small>)}
          </div>
        </>
      ) : (
        <p className="note">{t('No usage in this period.', 'Brak zużycia w tym okresie.', 'No hay uso en este período.')}</p>
      )}
      <div className="models">
        {loading && boneModels}
        {day && !models.length && <p className="note">{t('No usage at this time.', 'Brak zużycia w tym czasie.', 'No hubo uso en este momento.')}</p>}
        {models.map((m) => (
          <div className="model" key={`${m.tool} ${m.model}`}>
            <Avatar name={TITLES[m.tool]} color="" tool={m.tool} size={28} />
            <div>
              <span title={m.model}>{short(m.model) || TITLES[m.tool]}</span>
              <span className="bar"><i style={{ width: `${total[by] ? (amount(m) / total[by]) * 100 : 0}%` }} /></span>
              <small>
                {t('input', 'wejście', 'entrada')} {count(m.input)} · {t('output', 'wyjście', 'salida')} {count(m.output)} · {t('cache', 'pamięć podręczna', 'caché')} {count(m.read + m.write)}
              </small>
            </div>
            <div>
              <b title={by === 'cost' && m.cost === null ? t('No known price, for example a local model', 'Brak znanej ceny, na przykład model lokalny', 'Sin precio conocido, por ejemplo un modelo local') : undefined}>{by === 'cost' && m.cost === null ? '—' : show({ tokens: tokensOf(m), cost: m.cost ?? 0 })}</b>
              <small>{total[by] ? new Intl.NumberFormat(lang, { style: 'percent' }).format(amount(m) / total[by]) : ''}</small>
            </div>
          </div>
        ))}
      </div>
      <p className="note">
        {prices
          ? t('Estimated at public API prices. With a subscription you pay its fixed price, not this amount.', 'Szacunek według publicznych cen API. W abonamencie płacisz jego stałą cenę, a nie tę kwotę.', 'Estimación con los precios públicos de la API. Con una suscripción pagas su precio fijo, no este importe.')
          : t('Could not download model prices, so only tokens are shown.', 'Nie udało się pobrać cen modeli, więc widać same tokeny.', 'No se pudieron descargar los precios, así que solo se muestran los tokens.')}
      </p>
      <p className="note">{t('Counts all work of Claude, ChatGPT, OpenCode, Qwen Code and local models on this computer, also outside Koordo. Antigravity and Cursor are not counted.', 'Liczy całą pracę Claude, ChatGPT, OpenCode, Qwen Code i modeli lokalnych na tym komputerze, także poza Koordo. Antigravity i Cursor nie są liczone.', 'Cuenta todo el trabajo de Claude, ChatGPT, OpenCode, Qwen Code y modelos locales en este equipo, también fuera de Koordo. Antigravity y Cursor no se cuentan.')}</p>
    </div>
  );
}
