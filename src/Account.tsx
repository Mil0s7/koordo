// Zanim karta cokolwiek zrobi, pytamy: konto już zalogowane czy inne.
import { invoke } from './invoke.ts';
import { useEffect, useState } from 'react';
import { Row } from './Cloud.tsx';
import { t } from './i18n.ts';
import { icons, SupabaseStep } from './SupabaseStep.tsx';

// „usługa folder”: wybór pamiętany do końca sesji programu
const used = new Set<string>();

export function useAccount(service: string, folder: string): [boolean, () => void] {
  const key = `${service} ${folder}`;
  const [, redraw] = useState(0);
  return [used.has(key), () => (used.add(key), redraw((n) => n + 1))];
}

/** Czekanie na zgodę w przeglądarce. Założenie konta po drodze gubi stronę zgody, więc można ją otworzyć jeszcze raz. */
export function SignInWait({ service, url, title, detail }: { service: string; /** strona zgody, gdy zna ją karta; bez niej pamięta ją program */ url?: string; title?: string; detail?: string }) {
  return (
    <SupabaseStep pending check={<span className="dots"><i /><i /><i /></span>} title={title ?? t('Finish signing in in your browser…', 'Dokończ logowanie w przeglądarce…', 'Termina de iniciar sesión en el navegador…')}
      detail={detail ?? t('Just created an account? Open the page again and approve access.', 'Konto dopiero założone? Otwórz stronę ponownie i zatwierdź dostęp.', '¿Acabas de crear la cuenta? Abre la página de nuevo y aprueba el acceso.')}>
      <button className="action quiet" onClick={() => void (url ? invoke('open_url', { url }) : invoke('sign_in_reopen', { service })).catch(() => {})}>
        {t('Open again', 'Otwórz ponownie', 'Abrir de nuevo')}
      </button>
    </SupabaseStep>
  );
}

export function AccountRow({ name, chosen, use, other, failed }: { name?: string | null; chosen: boolean; use: () => void; other: () => void; failed?: boolean }) {
  return (
    <SupabaseStep pending={!chosen || failed} icon={failed ? icons.alert : icons.person} title={t('Account', 'Konto', 'Cuenta')} detail={name || t('Signed in', 'Zalogowano', 'Sesión iniciada')}>
      <button className="action quiet" onClick={other}>
        {t('Another account', 'Inne konto', 'Otra cuenta')}
      </button>
      {!chosen && (
        <button className="action" onClick={use}>
          {t('Use this one', 'Użyj tego', 'Usar esta')}
        </button>
      )}
    </SupabaseStep>
  );
}

// pobrana raz nazwa pokazuje się od razu przy następnym otwarciu, a w tle sprawdzamy, czy nadal ta
const names = new Map<string, string | null>();

/** Usługi logowane przez ich CLI: nazwę konta i przełączenie załatwia program. `changed`: karta czyta stan od nowa. */
export function CliAccount({ service, folder, chosen, use, changed, children }: { service: 'vercel' | 'netlify' | 'railway' | 'sentry'; folder: string; chosen: boolean; use: () => void; changed?: () => void; children?: React.ReactNode }) {
  // `undefined`: jeszcze pytamy (CLI potrzebuje kilku sekund), `null`: nazwy nie da się ustalić
  const key = `${service} ${folder}`;
  const [name, setName] = useState(() => names.get(key));
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState('');
  const read = () =>
    invoke<string | null>('account_name', { folder, service }).then(
      (found) => (names.set(key, found), setName(found)),
      () => setName(null),
    );
  useEffect(() => void read(), [folder, service]);

  const other = () => {
    setSwitching(true);
    setName(undefined);
    names.delete(key);
    setError('');
    invoke('account_switch', { folder, service })
      .then(() => (use(), changed?.()))
      .catch((e) => (setError(String(e)), changed?.()))
      .finally(() => (setSwitching(false), read()));
  };
  return (
    <>
      {switching && (service === 'vercel' || service === 'railway') ? (
        <SignInWait service={service} />
      ) : switching ? (
        <Row state="now" text={t('Finish signing in in your browser…', 'Dokończ logowanie w przeglądarce…', 'Termina de iniciar sesión en el navegador…')} />
      ) : name === undefined ? (
        <Row state="now" text={t('Checking sign-in…', 'Sprawdzam logowanie…', 'Comprobando la sesión…')} />
      ) : (
        // reszta karty (`children`) pojawia się razem z kontem, a nie przed nim
        <>
          <AccountRow name={name} chosen={chosen} use={use} other={other} failed={!!error} />
          {children}
        </>
      )}
      {error && <pre>{error}</pre>}
    </>
  );
}
