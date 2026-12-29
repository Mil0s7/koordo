// Wysyłanie maili logowania na karcie Supabase: Resend, domena, DNS i zapis w Supabase po Twoim kliknięciu.
import { useObservedCard } from './useObservedCard.ts';
import { invoke } from './invoke.ts';
import { useEffect, useState } from 'react';
import { Row } from './Cloud.tsx';
import { SupabaseStep } from './SupabaseStep.tsx';
import { t } from './i18n.ts';
import hostido from './logos/hostido.png';
import { Mark } from './Mark.tsx';
import { mainOf } from './state.ts';

/** Projekty, w których karta ma od razu pokazać kroki, bo poprosił o nie użytkownik albo zaczął je agent. */
export const mailAsked = new Set<string>();

type Status = { project: string; host: string | null; sender: string | null; localSite: boolean };
type Domain = { id: string; name: string; verified: boolean };
const PROVIDERS = { cloudflare: 'Cloudflare', hostido: 'Hostido' };
type Provider = keyof typeof PROVIDERS;
type Listed = Domain & { provider: Provider | null };
type Details = Domain & { cloudflare: boolean; link: string | null; records: { kind: string; name: string; value: string; priority: number | null }[] };
type Resend = { connected: boolean; logged_in?: boolean; loggedIn?: boolean };

const Dns = () => <svg viewBox="0 0 20 20"><circle cx="10" cy="4" r="2.2" /><circle cx="4" cy="15.5" r="2.2" /><circle cx="16" cy="15.5" r="2.2" /><path d="M9 6l-4 7.4M11 6l4 7.4M6.2 15.5h7.6" /></svg>;

/** Logo dostawcy DNS; nierozpoznany dostaje ogólny znak. */
const Logo = ({ of }: { of?: Provider | null }) => of === 'cloudflare' ? <Mark service="cloudflare" /> : of === 'hostido' ? <img className="mark hostido" src={hostido} alt="" /> : <Dns />;

export function SupabaseMail({ folder, id }: { folder: string; id: string }) {
  const [status, setStatus] = useState<Status | null>();
  const [open, setOpen] = useState(false);
  const [resend, setResend] = useState<Resend>();
  const [domains, setDomains] = useState<Listed[]>();
  const [domain, setDomain] = useState<Details>();
  const [added, setAdded] = useState('');
  const [local, setLocal] = useState('no-reply');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  // przeglądarka otwarta, czekamy na zgodę w Resend
  const [signing, setSigning] = useState(false);
  const [error, setError] = useState('');
  // właśnie włączone: koperta dojechała
  const [arrived, setArrived] = useState(false);

  const run = (action: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    action().catch((e) => setError(String(e))).finally(() => setBusy(false));
  };
  const read = async () => {
    const found = await invoke<Status | null>('smtp_status', { folder });
    setStatus(found);
    if (found) setName((old) => old || found.project);
    if (found && !found.host && mailAsked.has(mainOf(folder))) {
      setOpen(true);
      await load();
    }
  };
  const load = async () => {
    const account = await invoke<Resend>('resend_status', { folder });
    setResend(account);
    if (account.connected) setDomains(await invoke<Listed[]>('smtp_domains', { folder }));
  };
  useEffect(() => run(read), [folder]);
  // adres poprawiony w panelu Supabase: po powrocie do okna ostrzeżenie samo znika
  const localSite = !!status?.localSite;
  useEffect(() => {
    if (!localSite) return;
    const again = () => void invoke<Status | null>('smtp_status', { folder }).then((found) => found && setStatus(found), () => {});
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, [folder, localSite]);
  // zamknięta karta przestaje czekać na przeglądarkę
  useEffect(() => () => void invoke('oauth_login_cancel', { service: 'resend' }), []);

  // rekordy DNS rozchodzą się same, więc tylko pytamy, aż Resend je zobaczy
  const waiting = domain && !domain.verified ? domain.id : '';
  useEffect(() => {
    if (!waiting) return;
    let stale = false;
    const timer = setInterval(() => {
      invoke<Details>('smtp_domain', { folder, id: waiting }).then((found) => !stale && setDomain(found), (e) => !stale && setError(String(e)));
    }, 10_000);
    return () => {
      stale = true;
      clearInterval(timer);
    };
  }, [folder, waiting]);

  /** `other`: nowe logowanie, nawet gdy jakieś konto jest już połączone. */
  const connect = (other: boolean) =>
    run(async () => {
      if (!other && (resend?.loggedIn ?? resend?.logged_in)) await invoke('oauth_connect', { service: 'resend', folder });
      else {
        setSigning(true);
        try {
          await invoke('open_url', { url: await invoke<string>('oauth_login_start', { service: 'resend' }) });
          await invoke('oauth_login_wait', { service: 'resend', folder });
        } finally {
          setSigning(false);
        }
      }
      // domeny należą do konta, więc po zmianie wybiera się od nowa
      setDomain(undefined);
      setDomains(undefined);
      window.dispatchEvent(new Event('project-changed'));
      // tak samo jak karta Resend: agenci dostają narzędzia, a czekająca praca rusza
      window.dispatchEvent(new CustomEvent('oauth-linked', { detail: { folder, service: 'resend', title: 'Resend' } }));
      await load();
    });
  const toggle = () => {
    if (signing) void invoke('oauth_login_cancel', { service: 'resend' });
    setDomain(undefined);
    setArrived(false);
    mailAsked.delete(mainOf(folder));
    setOpen(!open);
    if (!open) run(load);
  };
  const approve = (url?: string) =>
    run(async () => {
      if (url) await invoke('open_url', { url });
      await invoke('smtp_domain_verify', { folder, id: domain!.id });
    });
  const enable = () =>
    run(async () => {
      try {
        await invoke('smtp_enable', { folder, domain: domain!.id, sender: `${local.trim()}@${domain!.name}`, name, seen: status!.host });
        setOpen(false);
        setArrived(true);
      } finally {
        // po błędzie też: podsumowanie ma pokazywać to, co jest naprawdę
        await read();
      }
    });

  useObservedCard(folder, 'resend', !!status);
  if (status === null) return null;
  if (!status) return error ? <pre>{error}</pre> : <Row state="now" text={t('Checking e-mail settings…', 'Sprawdzam ustawienia maili…', 'Comprobando el correo…')} />;
  const at = arrived ? 5 : !resend?.connected || signing ? 1 : !domain ? 2 : !domain.verified ? 3 : 4;
  const use = (action: () => Promise<Details>) => run(async () => setDomain(await action()));

  const sender = `${local.trim()}@${domain?.name}`;
  return (
    <>
      <SupabaseStep
        pending={!status.host}
        title={t('Sign-in emails', 'E-maile logowania', 'Correos de acceso')}
        detail={status.host
          ? status.sender ?? status.host
          : t('For now they only reach your Supabase team.', 'Dochodzą tylko do Twojego zespołu w Supabase.', 'Por ahora solo llegan a tu equipo de Supabase.')}
      >
        <button className={open ? 'action quiet' : 'action'} disabled={busy && !signing} onClick={toggle}>
          {open ? t('Cancel', 'Anuluj', 'Cancelar') : status.host ? t('Change', 'Zmień', 'Cambiar') : t('Turn on', 'Włącz', 'Activar')}
        </button>
      </SupabaseStep>

      {((open && resend) || arrived) && (
        <section className="mail">
          {/* `key`: nowy krok wjeżdża, a nie podmienia tekst w miejscu */}
          <div className="mail-now" key={at} aria-live="polite">
            {at === 1 && (
              <>
                <h4>{signing ? t('Finish in your browser', 'Dokończ w przeglądarce', 'Termina en el navegador') : t('Connect Resend', 'Połącz Resend', 'Conecta Resend')}</h4>
                <p>{signing
                  ? t('Allow access in Resend. This card moves on by itself.', 'Zezwól na dostęp w Resend. Karta sama przejdzie dalej.', 'Permite el acceso en Resend. La tarjeta avanzará sola.')
                  : t('Resend will deliver your e-mails. Agents in this project will also get its tools.', 'Resend będzie dostarczać Twoje maile. Agenci tego projektu też dostaną jego narzędzia.', 'Resend entregará tus correos. Los agentes de este proyecto también tendrán sus herramientas.')}</p>
                {!signing && <button className="mail-go" disabled={busy} onClick={() => connect(false)}>{t('Connect Resend', 'Połącz Resend', 'Conectar Resend')}</button>}
              </>
            )}
            {at === 2 && (
              <>
                <h4>{t('Which domain should e-mails come from?', 'Z której domeny mają wychodzić maile?', '¿Desde qué dominio saldrán los correos?')}</h4>
                {!domains && busy && <Row state="now" text={t('Reading your domains…', 'Wczytuję domeny…', 'Leyendo tus dominios…')} />}
                {domains && <div className="mail-domains">
                  {domains.map((d) => (
                    <button key={d.id} disabled={busy} onClick={() => use(() => invoke<Details>('smtp_domain', { folder, id: d.id }))}>
                      <span className="dns" role="img" aria-label={d.provider ? PROVIDERS[d.provider] : 'DNS'} title={d.provider ? PROVIDERS[d.provider] : undefined}><Logo of={d.provider} /></span>
                      <span>{d.name}</span>
                      <small className={d.verified ? 'ready' : undefined}>{d.verified ? t('ready', 'gotowa', 'listo') : t('needs DNS', 'czeka na DNS', 'falta DNS')}</small>
                    </button>
                  ))}
                  <form onSubmit={(e) => (e.preventDefault(), added.trim() && !busy && use(() => invoke<Details>('smtp_domain_add', { folder, name: added })))}>
                    <input aria-label={t('Another domain', 'Inna domena', 'Otro dominio')} placeholder={t('Another domain, e.g. example.com', 'Inna domena, np. example.com', 'Otro dominio, p. ej. example.com')} value={added} onChange={(e) => setAdded(e.target.value)} />
                    {added.trim() && <button className="mail-quiet" disabled={busy}>{t('Add', 'Dodaj', 'Añadir')}</button>}
                  </form>
                </div>}
                <p>{t('Not your domains?', 'To nie Twoje domeny?', '¿No son tus dominios?')} <button className="mail-link" disabled={busy} onClick={() => connect(true)}>{t('Use another Resend account', 'Użyj innego konta Resend', 'Usa otra cuenta de Resend')}</button></p>
              </>
            )}
            {at === 3 && domain && (
              <>
                <div className="mail-head">
                  <h4>{t(`Confirm that ${domain.name} is yours`, `Potwierdź, że ${domain.name} jest Twoja`, `Confirma que ${domain.name} es tuyo`)}</h4>
                  <div className="supabase-controls"><button className="action quiet" disabled={busy} onClick={() => setDomain(undefined)}>{t('Back', 'Wstecz', 'Atrás')}</button></div>
                </div>
                <p>{domain.link
                  ? t('Your DNS provider will show the records to add. I check every 10 seconds and move on by myself. You can close this card and come back.', 'Dostawca DNS pokaże rekordy do dodania. Sprawdzam co 10 sekund i sam przejdę dalej. Możesz zamknąć kartę i wrócić.', 'Tu proveedor de DNS mostrará los registros. Compruebo cada 10 segundos y avanzo solo. Puedes cerrar la tarjeta y volver.')
                  : t('Add these records at your DNS provider. I check every 10 seconds and move on by myself.', 'Dodaj te rekordy u dostawcy DNS. Sprawdzam co 10 sekund i sam przejdę dalej.', 'Añade estos registros en tu proveedor de DNS. Compruebo cada 10 segundos y avanzo solo.')}</p>
                {!domain.link && <pre>{domain.records.map((r) => `${r.kind}  ${r.name}\n${r.value}${r.priority === null ? '' : `  (${r.priority})`}`).join('\n\n')}</pre>}
                <button className="mail-go" disabled={busy} onClick={() => approve(domain.link ?? undefined)}>
                  {domain.link ? t('Approve in browser', 'Zatwierdź w przeglądarce', 'Aprobar en el navegador') : t('I added them', 'Rekordy dodane', 'Ya los añadí')}
                </button>
              </>
            )}
            {at === 4 && (
              <>
                <div className="mail-head">
                  <h4>{t('Who are the e-mails from?', 'Od kogo mają przychodzić maile?', '¿De quién son los correos?')}</h4>
                  <div className="supabase-controls"><button className="action quiet" disabled={busy} onClick={() => setDomain(undefined)}>{t('Back', 'Wstecz', 'Atrás')}</button></div>
                </div>
                <div className="mail-from">
                  <label>
                    {t('Name', 'Nazwa', 'Nombre')}
                    <input value={name} onChange={(e) => setName(e.target.value)} />
                  </label>
                  <label>
                    {t('Address', 'Adres', 'Dirección')}
                    <span><input value={local} onChange={(e) => setLocal(e.target.value)} />@{domain?.name}</span>
                  </label>
                </div>
                <p>{status.host && t(`This replaces ${status.host}. `, `To zastąpi ${status.host}. `, `Esto reemplaza ${status.host}. `)}{t('Limit: 30 e-mails an hour or more. The key goes straight to Supabase.', 'Limit: 30 maili na godzinę lub więcej. Klucz trafi prosto do Supabase.', 'Límite: 30 correos por hora o más. La clave va directa a Supabase.')}</p>
                <button className="mail-go" disabled={busy || !local.trim() || !name.trim()} title={sender} onClick={enable}>
                  {status.host ? t('Replace and turn on', 'Zastąp i włącz', 'Reemplazar y activar') : t('Turn on sending', 'Włącz wysyłanie', 'Activar envío')}
                </button>
              </>
            )}
            {at === 5 && (
              <>
                <h4>{t('SMTP settings saved', 'Ustawienia SMTP zapisane', 'Configuración SMTP guardada')}</h4>
                <p>{t('Sign up with an address outside your team to try it.', 'Na próbę załóż konto na adres spoza zespołu.', 'Regístrate con una dirección ajena al equipo para probarlo.')}</p>
              </>
            )}
          </div>
        </section>
      )}

      {status.localSite && (
        <p className="mail-warn">
          {t('Links in these e-mails lead to localhost.', 'Linki w tych mailach prowadzą na localhost.', 'Los enlaces de estos correos llevan a localhost.')}{' '}
          <button className="mail-link" onClick={() => run(() => invoke('open_url', { url: `https://supabase.com/dashboard/project/${id}/auth/url-configuration` }))}>{t('Change Site URL', 'Zmień Site URL', 'Cambiar Site URL')}</button>
        </p>
      )}
      {error && <pre>{error}</pre>}
    </>
  );
}
