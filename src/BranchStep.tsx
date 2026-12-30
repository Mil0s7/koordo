import { t } from './i18n.ts';
import { branchView, chooseBranch } from './branchStart.ts';
import { SupabaseStep, icons } from './SupabaseStep.tsx';
import './branchStep.css';

export function BranchStep({ run, view }: { run: number; view: NonNullable<ReturnType<typeof branchView>> }) {
  const { draft, error, changed, busy } = view;
  return (
    <div className="card cloud supabase-card step-card branch-step" aria-busy={!!busy}>
      <SupabaseStep pending icon={icons.clock}
        title={<span role="status">{draft
          ? t('Uncommitted changes', 'Niezatwierdzone zmiany', 'Cambios sin confirmar')
          : t('Git needs attention', 'Problem z przygotowaniem gałęzi', 'Problema al preparar la rama')}</span>}
        detail={draft ? <>
          {changed && <span className="branch-update">{t('Files changed. Review the list again.', 'Zmiany w plikach. Sprawdź listę ponownie.', 'Los archivos cambiaron. Revisa la lista.')}</span>}
          {t('Save the changes on', 'Zapisz zmiany na gałęzi', 'Guarda los cambios en')} <bdi>{draft.branch}</bdi>{t(' to start this task on a separate branch.', ', aby rozpocząć zadanie na osobnej gałęzi.', ' para iniciar la tarea en otra rama.')}
        </> : <span role="alert">{error}</span>}
      />
      {draft && <details className="env-keys" key={draft.revision}>
        <summary>{t('Changed files', 'Zmienione pliki', 'Archivos modificados')} ({draft.files.length})</summary>
        <ul tabIndex={0}>{draft.files.map(path => <li key={path}><bdi>{path}</bdi></li>)}</ul>
      </details>}
      <div className="branch-actions">
        {draft ? <>
          <button type="button" className="action" disabled={busy} onClick={() => chooseBranch(run, 'save')}>
            {t('Save and create branch', 'Zapisz i utwórz gałąź', 'Guardar y crear rama')}
          </button>
          <button type="button" disabled={busy} onClick={() => chooseBranch(run, 'keep')}>
            {t('Continue on', 'Kontynuuj na', 'Continuar en')} <bdi>{draft.branch}</bdi>
          </button>
        </> : <button type="button" className="action" disabled={busy} onClick={() => chooseBranch(run, 'retry')}>
          {t('Retry', 'Spróbuj ponownie', 'Reintentar')}
        </button>}
      </div>
    </div>
  );
}
