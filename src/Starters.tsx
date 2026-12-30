// Galeria starterów: karty jak w oknie „Wygląd”, każda ze wszystkimi logo usług stempla.
import { t } from './i18n.ts';
import { TileMark } from './Mark.tsx';
import { STARTERS, type Starter } from './state/starters.ts';

const tri = (x: [string, string, string]) => t(x[0], x[1], x[2]);

export function StarterGallery({ pick, close }: { pick: (starter: Starter) => void; close: () => void }) {
  return (
    <>
      <div className="starters">
        {STARTERS.map((starter) => (
          <button type="button" key={starter.id} onClick={() => pick(starter)}>
            <span className="marks">
              {starter.integrations.map((kind) => <TileMark key={kind} service={kind} />)}
            </span>
            <b>{tri(starter.name)}</b>
            <small>{tri(starter.blurb)}</small>
            <small>{starter.chips.join(' · ')}</small>
          </button>
        ))}
      </div>
      <div className="buttons">
        <button type="button" onClick={close}>{t('Cancel', 'Anuluj', 'Cancelar')}</button>
      </div>
    </>
  );
}