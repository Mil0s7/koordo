// Karta w czacie: kroki aktualizacji technologii (paczki, potem sprawdzenia projektu). Zleca ją panel „Technologie”.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { IntegrationCard } from './IntegrationCard.tsx';
import { Avatar } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { isMajor, reportRun, takePending, TechMark, type UpdateItem } from './Tech.tsx';
import { t } from './i18n.ts';

type Phase = 'update' | 'checks' | 'done';
/** `asked`: „Napraw” zleca sprawę dowodzącemu; po kliknięciu przycisk zostaje wyszarzony. */
type View = { items: UpdateItem[]; phase: Phase; failed?: { phase: Phase; log: string }; checks: number; asked: boolean; started: boolean };
const fresh = (items: UpdateItem[]): View => ({ items, phase: 'update', checks: 0, asked: false, started: false });
// przeżywa zmianę projektu: aktualizacja trwa dalej, a karta po powrocie pokazuje, dokąd doszła
const views = new Map<string, View>();

export function Update({ folder, close }: { folder: string; close: () => void }) {
  // zlecenie czytamy raz, przy otwarciu karty
  const [{ items, phase, failed, checks, asked }, show] = useState<View>(() => {
    const items = takePending(folder);
    if (items) views.set(folder, fresh(items));
    return views.get(folder) ?? fresh([]);
  });
  const names = items.map((x) => x.name);
  const put = (change: Partial<View>) => {
    const now = views.get(folder);
    // nowsza aktualizacja zajęła już kartę tego projektu
    if (now?.items !== items) return;
    views.set(folder, { ...now, ...change });
    window.dispatchEvent(new Event('tech-view'));
  };
  useEffect(() => {
    const read = () => show((old) => views.get(folder) ?? old);
    read();
    window.addEventListener('tech-view', read);
    return () => window.removeEventListener('tech-view', read);
  }, [folder]);

  const run = async (from: Phase) => {
    put({ failed: undefined });
    reportRun(folder, 'start', names);
    let at = from;
    // wynik zostaje w historii czatu, bo następna aktualizacja zastępuje tę kartę
    const list = items.map((x) => `${x.name} ${x.from ?? '?'} → ${x.to}`).join(', ');
    const note = (ok: boolean, text: string, phase = at, log = '') => window.dispatchEvent(new CustomEvent('tech-updated', { detail: { folder, ok, items, phase, log, text: `${ok ? '✓' : '✗'} ${t('Update', 'Aktualizacja', 'Actualización')}: ${list}${text}` } }));
    try {
      if (from === 'update') {
        put({ phase: 'update' });
        await invoke('project_update', { folder, names });
      }
      at = 'checks';
      put({ phase: 'checks' });
      put({ checks: await invoke<number>('project_checks', { folder }), phase: 'done' });
      reportRun(folder, 'end', names, true);
      note(true, '');
    } catch (error) {
      const log = String(error);
      put({ failed: { phase: at, log } });
      // pierwsza linia błędu sprawdzeń to nazwa kroku (lint, build…)
      const step = log.split('\n', 1)[0];
      note(false, at === 'update' ? ` — ${t('installing the packages failed', 'instalacja paczek nie wyszła', 'falló la instalación de paquetes')}` : ` — ${t('checks failed', 'sprawdzenia nie przeszły', 'las comprobaciones fallaron')}${step.length < 30 ? `: ${step}` : ''}`, at, log);
      // paczki mogły się już zmienić, więc panel czyta wersje od nowa także po porażce sprawdzeń
      reportRun(folder, 'end', names, at === 'checks');
    }
    // pliki projektu się zmieniły: panel czyta wersje od nowa
    window.dispatchEvent(new Event('project-changed'));
  };
  useEffect(() => {
    if (!items.length || views.get(folder)?.started) return;
    put({ started: true });
    void run('update');
  }, []);

  const step = (own: Phase, order: Phase[]): 'wait' | 'now' | 'done' | 'failed' =>
    failed?.phase === own ? 'failed' : order.indexOf(phase) > order.indexOf(own) || phase === 'done' ? 'done' : phase === own ? 'now' : 'wait';
  const updateState = step('update', ['update', 'checks', 'done']);
  const checksState = step('checks', ['update', 'checks', 'done']);
  // ponawiamy od kroku, który zawiódł, więc przycisk stoi w jego wierszu
  const retry = failed && (
    <button className="action" onClick={() => (put({ asked: false }), void run(failed.phase))}>
      {t('Try again', 'Spróbuj ponownie', 'Reintentar')}
    </button>
  );
  const fix = failed && (
    <button
      className="action primary-action"
      disabled={asked}
      title={t('The coordinator works out what broke and fixes it or goes back to the previous version', 'Koordynator ustali, co się zepsuło, i naprawi albo wróci do poprzedniej wersji', 'El coordinador averigua qué se rompió y lo arregla o vuelve a la versión anterior')}
      onClick={() => (put({ asked: true }), window.dispatchEvent(new CustomEvent('tech-fix', { detail: { folder, items, phase: failed.phase, log: failed.log } })))}
    >
      {asked ? t('Handed over', 'Zlecone', 'Encargado') : t('Fix', 'Napraw', 'Arreglar')}
    </button>
  );
  const title = items.length === 1 ? items[0].name : `${items.length} ${t('technologies', 'technologii', 'tecnologías')}`;

  return (
    <article className="message" data-card="update">
      <Avatar name="koordo" color="" />
      <div className="body">
        <header>
          <strong>koordo</strong>
        </header>
        <IntegrationCard>
          <div className="title">
            {items[0] && <TechMark name={items[0].name} />}
            {t('Update', 'Aktualizacja', 'Actualización')}: {title}
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>
          {!items.length && <Row state="failed" text={t('Nothing to update', 'Nic do aktualizacji', 'Nada que actualizar')} />}
          {items.map((x, i) => (
            <Row
              key={x.name}
              state={updateState}
              text={<><TechMark name={x.name} />{x.name} {x.from ?? '?'} → {x.to}{isMajor(x.from, x.to) && <small className="warn"> ⚠ {t('major change', 'duża zmiana', 'cambio grande')}</small>}</>}
            >
              {i === 0 && failed?.phase === 'update' && <>{fix}{retry}</>}
            </Row>
          ))}
          {items.length > 0 && (
            <Row
              state={checksState}
              text={
                checksState === 'done' ? (checks ? `${t('Checks passed', 'Sprawdzenia przeszły', 'Las comprobaciones pasaron')}: ${checks}` : t('The project has no checks', 'Projekt nie ma sprawdzeń', 'El proyecto no tiene comprobaciones'))
                : checksState === 'failed' ? `${t('Checks failed', 'Sprawdzenia nie przeszły', 'Las comprobaciones fallaron')}${failed && failed.log.split('\n', 1)[0].length < 30 ? `: ${failed.log.split('\n', 1)[0]}` : ''}`
                : checksState === 'now' ? t('Checking the project…', 'Sprawdzam projekt…', 'Comprobando el proyecto…')
                : t('Project checks', 'Sprawdzenia projektu', 'Comprobaciones del proyecto')
              }
            >
              {failed?.phase === 'checks' && <>{fix}{retry}</>}
            </Row>
          )}
          {phase === 'done' && !failed && <Row state="done" text={t('Changed: package.json and the lockfile', 'Zmienione: package.json i lockfile', 'Cambiados: package.json y el lockfile')} />}
          {failed && <pre>{failed.log}</pre>}
        </IntegrationCard>
      </div>
    </article>
  );
}
