import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Avatar } from './Chat.tsx';
import { CardHeader, IntegrationCard } from './IntegrationCard.tsx';
import { t } from './i18n.ts';
import { invoke } from './invoke.ts';
import { queueMerges, windowNumber, type MergePreview, type PickedBranch } from './projectMerge.ts';
import { chatTitle, idle, isMain, type Project } from './state.ts';
import type { SetState } from './useWork.ts';
import './projectMerge.css';

type Snapshot = { preview?: MergePreview | null; error?: string };
type Entry = Snapshot & { project: Project; folder: string; busy: boolean };
const Board = createContext<{
  rows: Entry[]; ready: PickedBranch[]; main?: Project; locked: boolean;
  refresh: () => void; start: (picks: PickedBranch[]) => void;
} | null>(null);

export function MergeBoard({ chats, setState, children }: { chats: Project[]; setState: SetState; children: ReactNode }) {
  const main = chats.find(p => isMain(p.config.folder));
  const others = chats.filter(p => p !== main);
  const [version, bump] = useState(0);
  const [snapshot, setSnapshot] = useState<Record<string, Snapshot>>({});
  const refresh = () => bump(n => n + 1);
  // Zmiana tekstu podczas odpowiedzi nie powinna uruchamiać Gita.
  const key = JSON.stringify(others.filter(idle).map(p => p.config.folder));
  const rootBusy = !main || !idle(main);
  useEffect(() => {
    let stale = false;
    setSnapshot({});
    const folders: string[] = JSON.parse(key);
    for (const folder of folders) {
      const put = (entry: Snapshot) => { if (!stale) setSnapshot(prev => ({ ...prev, [folder]: entry })); };
      invoke<MergePreview | null>('merge_preview', { folder }).then(preview => put({ preview }), error => put({ error: String(error) }));
    }
    window.addEventListener('focus', refresh);
    window.addEventListener('project-changed', refresh);
    return () => {
      stale = true;
      window.removeEventListener('focus', refresh);
      window.removeEventListener('project-changed', refresh);
    };
  }, [key, version, rootBusy]);

  const rows = others.map(project => {
    const folder = project.config.folder;
    return { project, folder, busy: !idle(project), ...snapshot[folder] };
  });
  const ready = rows.flatMap(({ folder, preview, project, busy }) =>
    !busy && !project.unproven && preview?.status === 'ready' ? [{ folder, preview }] : []);
  const locked = rootBusy || rows.some(row => row.project.merge !== undefined);
  const start = (picks: PickedBranch[]) => {
    if (main && !locked) setState(state => state && queueMerges(state, main.config.folder, picks));
  };
  return <Board.Provider value={{ rows, ready, main, locked, refresh, start }}>{children}</Board.Provider>;
}

const title = () => t('Merge branches', 'Scalanie', 'Fusionar ramas');
function BranchIcon() {
  return <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
    <circle cx="5" cy="4" r="2"/><circle cx="5" cy="16" r="2"/><circle cx="15" cy="5" r="2"/>
    <path d="M5 6v8M15 7c0 6-10 2-10 7"/>
  </svg>;
}

export function MergeButton({ open }: { open: () => void }) {
  const board = useContext(Board);
  if (!board?.rows.length) return null;
  const count = board.ready.length;
  return <button className="mcp merge-link" onClick={open} type="button">
    <span className="service"><BranchIcon /></span>
    <span className="who"><b>{title()}</b><small>{count
      ? t('Ready', 'Gotowe', 'Listas')
      : t('View branches', 'Zobacz gałęzie', 'Ver ramas')}</small></span>
    {count > 0 && <span className="merge-count">{count}</span>}
  </button>;
}

function status({ busy, preview, error, project }: Entry) {
  if (project.merge !== undefined) return t('Merging…', 'Scalanie…', 'Fusionando…');
  if (busy) return t('In progress', 'W trakcie pracy', 'En curso');
  if (error) return error;
  if (preview === undefined) return t('Checking…', 'Sprawdzam…', 'Comprobando…');
  if (!preview) return t('Up to date', 'Bez zmian do scalenia', 'Al día');
  if (preview.status === 'conflict') return t('Conflict or merge check failed', 'Konflikt lub błąd sprawdzania gałęzi', 'Conflicto o error de comprobación');
  if (preview.status === 'blocked') return t('Target branch is not active', 'Gałąź docelowa nie jest aktywna', 'Rama de destino inactiva');
  if (preview.status === 'manual' || project.unproven) return t('Review before merging. Checks may be incomplete.', 'Sprawdź zmiany przed scaleniem. Mogą być niezweryfikowane.', 'Revisa los cambios. Pueden estar sin verificar.');
  return t('Ready', 'Gotowe', 'Lista');
}

export function MergeCard({ close }: { close: () => void }) {
  const board = useContext(Board);
  const [confirm, setConfirm] = useState<MergePreview>();
  useEffect(() => { board?.refresh(); }, []);
  if (!board) return null;
  const { rows, ready, main, locked, refresh, start } = board;
  const dismiss = t('Close', 'Zamknij', 'Cerrar');
  return <article className="message" data-card="merge">
    <Avatar name="koordo" color="" />
    <div className="body">
      <CardHeader />
      <IntegrationCard className="merge-card">
        <div className="title"><BranchIcon />{t('Project merge', 'Scalanie projektu', 'Fusión del proyecto')}
          <button aria-label={dismiss} title={dismiss} onClick={close}>✕</button>
        </div>
        {!rows.length && <span>{t('No other chats in this project.', 'Projekt nie ma innych rozmów.', 'No hay otros chats en el proyecto.')}</span>}
        {rows.map(row => {
          const { project, preview, folder, busy } = row;
          const manual = preview?.status === 'manual' || !!project.unproven;
          const asking = manual && !!preview && confirm === preview;
          return <div key={folder} className="merge-branch">
            <div className="merge-info">
              <strong>{windowNumber(project)} · {chatTitle(project)}</strong>
              {!busy && preview && <small>{preview.branch} → {preview.base}</small>}
              <span className={row.error || preview?.status === 'conflict' ? 'warn' : ''}>{status(row)}</span>
            </div>
            {!busy && preview && ['ready', 'manual'].includes(preview.status) && <button className="action" disabled={locked}
              aria-label={t('Merge', 'Scal', 'Fusionar') + ' ' + windowNumber(project) + (asking ? ' · ' + t('Confirm', 'Potwierdź', 'Confirmar') : '')}
              onClick={() => {
                if (manual && !asking) return setConfirm(preview);
                setConfirm(undefined);
                start([{ folder, preview }]);
              }}>{asking ? t('Confirm merge', 'Potwierdź scalenie', 'Confirmar fusión') : t('Merge', 'Scal', 'Fusionar')}</button>}
            {asking && <button onClick={() => setConfirm(undefined)}>{t('Cancel', 'Anuluj', 'Cancelar')}</button>}
          </div>;
        })}
        <div role="status">{main?.mergeChecks === 'checking' ? t('Checking the project…', 'Sprawdzam projekt…', 'Comprobando el proyecto…')
          : main?.mergeChecks === 'merging' ? t('Merging selected branches…', 'Scalam wybrane gałęzie…', 'Fusionando las ramas elegidas…')
          : main && !idle(main) ? t(`Wait for the chat “${chatTitle(main)}” to finish.`, `Poczekaj, aż skończy się praca w rozmowie „${chatTitle(main)}”.`, `Espera a que termine el chat “${chatTitle(main)}”.`)
          : confirm && rows.some(r => r.preview === confirm) ? t('This commits local changes even if checks failed. Project checks run after merging.', 'Zatwierdzisz lokalne zmiany nawet po nieudanych sprawdzeniach. Po scaleniu Koordo uruchomi sprawdzenia projektu.', 'Se confirmarán los cambios aunque fallen las comprobaciones. Se ejecutarán de nuevo tras la fusión.')
          : ready.length ? t('Project checks run after merging.', 'Po scaleniu Koordo uruchomi sprawdzenia projektu.', 'Se ejecutarán las comprobaciones tras la fusión.') : null}</div>
        {!!rows.length && <div className="merge-actions">
          <button onClick={() => { setConfirm(undefined); refresh(); }}>{t('Refresh', 'Odśwież', 'Actualizar')}</button>
          <button className="action" disabled={locked || !ready.length} onClick={() => { setConfirm(undefined); start(ready); }}>
            {t('Merge ready branches', 'Scal gotowe zmiany', 'Fusionar ramas listas')} ({ready.length})
          </button>
        </div>}
      </IntegrationCard>
    </div>
  </article>;
}
