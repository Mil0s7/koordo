// Wiersz „Klucz dostępu” na karcie usługi: unieważnia stary klucz i loguje od nowa. Projekty dzielą jedno logowanie, więc nowy klucz dostają wszystkie.
import { useState } from 'react';
import { lang, t } from './i18n.ts';
import { invoke } from './invoke.ts';
import { askFirst } from './Removals.tsx';
import { clock } from './state.ts';
import { icons, SupabaseStep } from './SupabaseStep.tsx';

/** Usługi, w których klucz usuwa się na ich stronie. */
const PAGES: Partial<Record<string, () => string>> = {
  supabase: () => t('Delete the token that the Supabase CLI created on this computer. Its name starts with cli_.', 'Usuń token, który program Supabase utworzył na tym komputerze. Jego nazwa zaczyna się od cli_.', 'Elimina el token que la CLI de Supabase creó en este equipo. Su nombre empieza por cli_.'),
};
// krótki token, którego usługa nie cofa od razu; przeżywa zamknięcie karty (0: nie wiadomo, do kiedy)
const expiring = new Map<string, number>();
const SAVED = 'key-replaced:';

/** „Wymieniony dziś o 03:01”, a od następnego dnia „Wymieniony 1 stycznia”. */
function replaced(at: number) {
  const day = new Date(at);
  const now = new Date();
  if (day.toDateString() === now.toDateString()) return `${t('Replaced today at', 'Wymieniony dziś o', 'Cambiada hoy a las')} ${clock(at)}`;
  const date = day.toLocaleDateString(lang, { day: 'numeric', month: 'long', ...(day.getFullYear() !== now.getFullYear() && { year: 'numeric' }) });
  return `${t('Replaced on', 'Wymieniony', 'Cambiada el')} ${date}`;
}

/** `again`: logowanie karty. `single`: nowe logowanie odłącza pozostałe projekty. */
export function KeyStep({ service, title, folder, again, single }: { service: string; title: string; folder: string; again: () => void; single?: boolean }) {
  const [step, setStep] = useState<'' | 'revoking' | 'page' | 'checking'>('');
  const [error, setError] = useState('');
  const page = PAGES[service];
  const run = (during: 'revoking' | 'checking', action: () => Promise<void>, back: '' | 'page') => {
    setStep(during);
    setError('');
    action().catch((e) => (setError(String(e)), setStep(back)));
  };
  const done = () => {
    localStorage.setItem(SAVED + service, String(Date.now()));
    setStep('');
    again();
  };
  const revoke = () => run('revoking', async () => {
    const left = await invoke<number | null>('key_revoke', { service, folder });
    if (page) return setStep('page');
    if (left === null) expiring.delete(service);
    else expiring.set(service, left && Date.now() + left * 60_000);
    done();
  }, '');
  const check = () => run('checking', async () => {
    await invoke('key_gone');
    done();
  }, 'page');
  const until = expiring.get(service);
  const at = Number(localStorage.getItem(SAVED + service));
  const old = until === 0 ? t('Replaced. The old one may still work for a short time.', 'Wymieniony. Stary może jeszcze chwilę działać.', 'Cambiada. La anterior puede funcionar un poco más.')
    : until && until > Date.now() ? `${t('Replaced. The old one stops working by', 'Wymieniony. Stary przestanie działać do', 'Cambiada. La anterior dejará de funcionar antes de las')} ${clock(until)}`
    : at ? replaced(at)
    : t('Agents use it instead of your password', 'Agenci używają go zamiast Twojego hasła', 'Los agentes la usan en lugar de tu contraseña');
  const ask = () => askFirst({
    title: t(`Replace the ${title} key?`, `Wymienić klucz ${title}?`, `¿Cambiar la clave de ${title}?`),
    text: <>
      <p>{page ? t('Koordo opens the page where you delete the old key, and then you sign in again.', 'Koordo otworzy stronę, na której usuniesz stary klucz, a potem zalogujesz się ponownie.', 'Koordo abre la página donde eliminas la clave anterior y luego inicias sesión de nuevo.')
        : t('Koordo revokes the old key, and then you sign in again in the browser.', 'Koordo unieważni stary klucz, a potem zalogujesz się ponownie w przeglądarce.', 'Koordo revoca la clave anterior y luego inicias sesión de nuevo en el navegador.')}</p>
      <p>{single ? t('Other projects will need to be connected again.', 'Pozostałe projekty trzeba będzie połączyć ponownie.', 'Habrá que volver a conectar los demás proyectos.')
        : t('All connected projects get the new key.', 'Nowy klucz dostaną wszystkie połączone projekty.', 'Todos los proyectos conectados reciben la clave nueva.')}</p>
      <p className="kept">{t('Keys in .env files and on deployed sites do not change.', 'Klucze w plikach .env i na wdrożonych stronach się nie zmienią.', 'Las claves de los archivos .env y de los sitios desplegados no cambian.')}</p>
    </>,
    go: t('Replace key', 'Wymień klucz', 'Cambiar clave'),
    onGo: revoke,
  });
  const waiting = step === 'page' || step === 'checking';
  const busy = step === 'revoking' || step === 'checking';
  return (
    <>
      <SupabaseStep pending={waiting || !!error} icon={error ? icons.alert : icons.key}
        title={waiting ? t('Delete the old key in the browser', 'Usuń stary klucz w przeglądarce', 'Elimina la clave anterior en el navegador') : t('Access key', 'Klucz dostępu', 'Clave de acceso')}
        detail={<span role="status">{waiting ? page?.() : step === 'revoking' ? t('Revoking…', 'Unieważniam…', 'Revocando…') : old}</span>}>
        {waiting && <button className="action quiet" disabled={busy} onClick={() => setStep('')}>{t('Cancel', 'Anuluj', 'Cancelar')}</button>}
        <button className={busy ? 'action spinning' : waiting ? 'action' : 'action quiet'} disabled={busy} aria-busy={busy} onClick={waiting ? check : ask}>
          {waiting ? t('Deleted', 'Usunięty', 'Eliminada') : t('Replace key', 'Wymień klucz', 'Cambiar clave')}
        </button>
      </SupabaseStep>
      {error && <pre role="alert">{error}</pre>}
    </>
  );
}
