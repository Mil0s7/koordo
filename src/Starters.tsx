// Galeria starterów: karta na preset, klik wybiera i wraca do formularza z banerem stempla.
import { t } from './i18n.ts';
import { TileMark } from './Mark.tsx';
import { STARTERS, type Starter } from './state/starters.ts';

const tri = (x: [string, string, string]) => t(x[0], x[1], x[2]);

export function StarterGallery({ pick, close }: { pick: (starter: Starter) => void; close: () => void }) {
  return (
    <div className="scroll">
      {STARTERS.map((starter) => (
        <button type="button" className="option" key={starter.id} onClick={() => pick(starter)}>
          <TileMark service={starter.integrations[0]} />
          <span>
            <b>{tri(starter.name)}</b>
            <small>{tri(starter.blurb)} · {starter.chips.join(' · ')}</small>
          </span>
        </button>
      ))}
      <div className="buttons">
        <button type="button" onClick={close}>{t('Cancel', 'Anuluj', 'Cancelar')}</button>
      </div>
    </div>
  );
}