// Karta w czacie: kroki aktualizacji technologii (paczki, potem sprawdzenia projektu). Zleca ją panel „Technologie”.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { IntegrationCard } from './IntegrationCard.tsx';
import { Avatar } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { isMajor, reportRun, takePending, TechMark, type UpdateItem } from './Tech.tsx';
import { t } from './i18n.ts';

type Phase = 'update' | 'checks' | 'done';

export function Update({ folder, close }: { folder: string; close: () => void }) {
  // zlecenie czytamy raz, przy otwarciu karty
  const [items] = useState<UpdateItem[]>(() => takePending(folder) ?? []);
  const [phase, setPhase] = useState<Phase>('update');
  const [failed, setFailed] = useState<{ phase: Phase; log: string }>();
  const [checks, setChecks] = useState(0);
  // „Napraw” zleca sprawę dowodzącemu; po kliknięciu przycisk zostaje wyszarzony
  const [asked, setAsked] = useState(false);
  const names = items.map((x) => x.name);
  const started = useRef(false);

  const run = async (from: Phase) => {
    setFailed(undefined);
    reportRun(folder, 'start', names);
    let at = from;
    // wynik zostaje w historii czatu, bo następna aktualizacja zastępuje tę kartę
    const list = items.map((x) => `${x.name} ${x.from ?? '?'} → ${x.to}`).join(', ');
    const note = (ok: boolean, text: string, phase = at, log = '') => window.dispatchEvent(new CustomEvent('tech-updated', { detail: { folder, ok, items, phase, log, text: `${ok ? '✓' : '✗'} ${t('Update', 'Aktualizacja', 'Actualización')}: ${list}${text}` } }));
    try {
      if (from === 'update') {
        setPhase('update');
        await invoke('project_update', { folder, names });
      }
      at = 'checks';
      setPhase('checks');
      setChecks(await invoke<number>('project_checks', { folder }));
      setPhase('done');
      reportRun(folder, 'end', names, true);
      note(true, '');
    } catch (error) {
      const log = String(error);
      setFailed({ phase: at, log });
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
    if (started.current || !items.length) return;
    started.current = true;
    void run('update');
  }, []);

  const step = (own: Phase, order: Phase[]): 'wait' | 'now' | 'done' | 'failed' =>
    failed?.phase === own ? 'failed' : order.indexOf(phase) > order.indexOf(own) || phase === 'done' ? 'done' : phase === own ? 'now' : 'wait';
  const updateState = step('update', ['update', 'checks', 'done']);
  const checksState = step('checks', ['update', 'checks', 'done']);
  // ponawiamy od kroku, który zawiódł, więc przycisk stoi w jego wierszu
  const retry = failed && (
    <button className="action" onClick={() => (setAsked(false), void run(failed.phase))}>
      {t('Try again', 'Spróbuj ponownie', 'Reintentar')}
    </button>
  );
  const fix = failed && (
    <button
      className="action primary-action"
      disabled={asked}
      title={t('The coordinator works out what broke and fixes it or goes back to the previous version', 'Koordynator ustali, co się zepsuło, i naprawi albo wróci do poprzedniej wersji', 'El coordinador averigua qué se rompió y lo arregla o vuelve a la versión anterior')}
      onClick={() => (setAsked(true), window.dispatchEvent(new CustomEvent('tech-fix', { detail: { folder, items, phase: failed.phase, log: failed.log } })))}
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
              text={<>{x.name} {x.from ?? '?'} → {x.to}{isMajor(x.from, x.to) && <small className="warn"> ⚠ {t('major change', 'duża zmiana', 'cambio grande')}</small>}</>}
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
