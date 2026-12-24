// Karta recenzji w czacie (tryb „pytaj”): po pracy programisty Ty wybierasz, jak ją sprawdzić albo czy wcale.
import { useLayoutEffect, useRef, useState } from 'react';
import { Avatar, Nick } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { t } from './i18n.ts';
import type { Known } from './mentions.ts';
import type { Order, ReviewChoice } from './state.ts';

export function Review({ folder, order, known }: { folder: string; order: Order; known: Known }) {
  const card = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    card.current?.scrollIntoView({ block: 'nearest' });
  }, [order]);
  const [always, setAlways] = useState(false);
  const choose = (choice: ReviewChoice) => {
    // Włącza „Automatyczną recenzję” w panelu zespołu.
    if (always) window.dispatchEvent(new CustomEvent('review-mode', { detail: { folder, ask: false } }));
    window.dispatchEvent(new CustomEvent('review', { detail: { folder, choice } }));
  };

  return (
    <article className="message" ref={card}>
      <Avatar name="koordo" color="" />
      <div className="body">
        <header>
          <strong>koordo</strong>
        </header>
        <div className="card cloud">
          <div className="title">{t('Review', 'Recenzja', 'Revisión')}</div>
          <Row state="done" text={<>{t('Done by', 'Zrobione przez', 'Hecho por')} <Nick name={order.job?.author ?? ''} known={known} />{order.job?.marks ? ` · ${order.job.marks}` : ''}</>} />
          <Row state="wait" text={<>{t('Should it be checked by', 'Czy ma to sprawdzić', '¿Quieres que lo revise')} <Nick name={order.to} known={known} />?</>} />
          <div className="row">
            <label className="step">
              <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} />
              <span>{t('Always review from now on, do not ask', 'Od teraz zawsze rób recenzję, nie pytaj', 'Revisar siempre a partir de ahora, sin preguntar')}</span>
            </label>
          </div>
          <div className="fields">
            <button className="action" onClick={() => choose('light')}>
              {t('Quick check', 'Sprawdź lekko', 'Revisión rápida')}
            </button>
            <button className="action" onClick={() => choose('deep')}>
              {t('Thorough check', 'Sprawdź dokładnie', 'Revisión a fondo')}
            </button>
            <button className="action" disabled={always} onClick={() => choose('skip')}>
              {t('Skip', 'Pomiń', 'Omitir')}
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}

/** Praca, której kodu nikt nie uruchomił. Kliknięcie uruchamia skrypty projektu, także te napisane przez agenta. */
export function Unproven({ folder, author, known }: { folder: string; author: string; known: Known }) {
  return (
    <article className="message" data-card="unproven">
      <Avatar name="koordo" color="" />
      <div className="body">
        <header>
          <strong>koordo</strong>
        </header>
        <div className="card cloud">
          <div className="title">{t('Does this code work?', 'Czy ten kod działa?', '¿Funciona este código?')}</div>
          <Row state="wait" text={<>{t('Nobody has run it yet. Written by', 'Nikt go jeszcze nie uruchomił. Autor:', 'Nadie lo ha ejecutado todavía. Autor:')} <Nick name={author} known={known} /></>} />
          <p className="note">{t('Koordo will install the packages and run the checks from the project, with your permissions.', 'Koordo zainstaluje paczki i uruchomi sprawdzenia z projektu, z Twoimi uprawnieniami.', 'Koordo instalará los paquetes y ejecutará las comprobaciones del proyecto, con tus permisos.')}</p>
          <div className="fields">
            <button className="action" onClick={() => window.dispatchEvent(new CustomEvent('prove', { detail: folder }))}>
              {t('Check now', 'Sprawdź teraz', 'Comprobar ahora')}
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}
