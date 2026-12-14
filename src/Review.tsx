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
    // to samo ustawienie co przełącznik „Pytaj przed recenzją” w panelu zespołu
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
          <div className="title">{t('Review', 'Recenzja')}</div>
          <Row state="done" text={<>{t('Done by', 'Zrobione przez')} <Nick name={order.job?.author ?? ''} known={known} />{order.job?.marks ? ` · ${order.job.marks}` : ''}</>} />
          <Row state="wait" text={<>{t('Should it be checked by', 'Czy ma to sprawdzić')} <Nick name={order.to} known={known} />?</>} />
          <div className="row">
            <label className="step">
              <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} />
              <span>{t('Always review from now on, do not ask', 'Od teraz zawsze rób recenzję, nie pytaj')}</span>
            </label>
          </div>
          <div className="fields">
            <button className="action" onClick={() => choose('light')}>
              {t('Quick check', 'Sprawdź lekko')}
            </button>
            <button className="action" onClick={() => choose('deep')}>
              {t('Thorough check', 'Sprawdź dokładnie')}
            </button>
            <button className="action" disabled={always} onClick={() => choose('skip')}>
              {t('Skip', 'Pomiń')}
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}
