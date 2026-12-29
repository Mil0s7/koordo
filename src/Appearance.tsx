import { useState } from 'react';
import { t } from './i18n.ts';
import { setTheme, theme, type Theme } from './theme.ts';

/** Miniatura okna. Kolory bierze ze zmiennych motywu, który ma ustawiony w `data-theme`. */
const Preview = ({ id }: { id: Theme }) => (
  <svg data-theme={id} viewBox="0 0 170 106" aria-hidden="true">
    <path fill="var(--chat)" d="M0 0h170v106H0z" />
    <path fill="var(--rail)" d="M0 0h46v106H0z" />
    <rect fill="var(--blue)" x="6" y="10" width="8" height="8" rx="2" />
    <rect fill="var(--blue)" x="18" y="10" width="22" height="8" rx="2" opacity=".5" />
    {[25, 39, 53, 67].map((y) => (
      <g key={y}>
        <rect fill="var(--active)" x="6" y={y} width="8" height="8" rx="2" />
        <rect fill="var(--muted)" x="19" y={y + 2.5} width="20" height="3" rx="1.5" opacity=".7" />
      </g>
    ))}
    <rect fill="var(--active)" x="51" y="9" width="112" height="8" rx="2" />
    {[24, 45, 66].map((y) => (
      <g key={y}>
        <circle fill="var(--blue)" cx="56" cy={y + 5} r="4" opacity=".8" />
        <rect fill="var(--text)" x="66" y={y + 1} width="35" height="3" rx="1.5" />
        <rect fill="var(--muted)" x="66" y={y + 8} width="69" height="3" rx="1.5" opacity=".7" />
        <rect fill="var(--muted)" x="66" y={y + 13} width="51" height="3" rx="1.5" opacity=".4" />
      </g>
    ))}
    <rect fill="var(--active)" x="51" y="89" width="112" height="11" rx="3" />
    <rect fill="var(--blue)" x="150" y="92" width="8" height="5" rx="1.5" />
  </svg>
);

/** Strona „Wygląd”. */
export function Appearance() {
  const [picked, setPicked] = useState<Theme>(theme);
  const names: Record<Theme, string> = { plum: t('Plum', 'Śliwkowy', 'Ciruela'), dark: t('Dark', 'Ciemny', 'Oscuro'), gray: t('Gray', 'Szary', 'Gris'), light: t('Light', 'Jasny', 'Claro') };
  return (
    <fieldset className="themes">
      <legend>
        <b>{t('Theme', 'Motyw', 'Tema')}</b>
        <small>{t('Colors of the window.', 'Kolory okna.', 'Colores de la ventana.')}</small>
      </legend>
      {(Object.entries(names) as [Theme, string][]).map(([id, name]) => (
        <label key={id}>
          <input type="radio" name="theme" checked={picked === id} onChange={() => (setTheme(id), setPicked(id))} />
          <Preview id={id} />
          <span>{name}</span>
          <i><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 2.8L12.5 5" /></svg></i>
        </label>
      ))}
    </fieldset>
  );
}
