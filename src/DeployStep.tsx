// Wiersz z polem wyboru: czy hosting ma wdrożyć stronę po wysłaniu. Wspólny dla „Gotowe do wysłania” i karty GitHub.
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';
import { mainOf, type Host } from './state.ts';
import { SupabaseStep } from './SupabaseStep.tsx';

/** Projekty z odznaczonym wdrożeniem: wybór z „Gotowe do wysłania” przechodzi na kartę wysyłki. */
const skipped = new Set<string>();
export const skipsDeploy = (folder: string) => skipped.has(mainOf(folder));
const setSkipDeploy = (folder: string, skip: boolean) => void (skip ? skipped.add(mainOf(folder)) : skipped.delete(mainOf(folder)));

export function DeployStep({ host, folder, deploy, held, change }: { host: Host; folder: string; deploy: boolean; held?: boolean; change: (deploy: boolean) => void }) {
  return (
    <SupabaseStep
      pending
      title={<><Mark service={host === 'Vercel' ? 'vercel' : 'cloudflare'} />{host}</>}
      detail={
        held ? t('Sent to the koordo-preview branch. The live site is unchanged.', 'Wysłane na gałąź koordo-preview. Działająca strona bez zmian.', 'Enviado a la rama koordo-preview. El sitio publicado no cambia.')
          : deploy ? t('Deploys the site by itself after sending', 'Sam wdroży stronę po wysłaniu', 'Despliega el sitio solo tras el envío')
            : t('The live site stays as it is', 'Działająca strona zostanie bez zmian', 'El sitio publicado no cambia')
      }
      check={
        <input
          type="checkbox"
          checked={deploy}
          aria-label={t(`Update the live site on ${host}`, `Zaktualizuj stronę na ${host}`, `Actualizar el sitio en ${host}`)}
          onChange={(e) => (setSkipDeploy(folder, !e.target.checked), change(e.target.checked))}
        />
      }
    />
  );
}
