// Wysyłanie maili logowania na karcie Supabase: Resend, domena, DNS i zapis w Supabase po Twoim kliknięciu.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Row } from './Cloud.tsx';
import { notifyOn } from './alerts.ts';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';
import { alertUser } from './Notices.tsx';
import { mainOf } from './state.ts';

type Steps = Record<string, { domain: string; shown: boolean }>;
const saved = () => JSON.parse(localStorage.getItem('mail-steps') ?? '{}') as Steps;
const save = (steps: Steps) => localStorage.setItem('mail-steps', JSON.stringify(steps));
/** Niedokończone kroki maili każdego projektu, zapisane na dysku: karta wraca po restarcie, aż maile zostaną włączone. */
export const mailSteps = {
  get: (folder: string) => saved()[mainOf(folder)],
  set(folder: string, change: Partial<Steps[string]>) {
    const all = saved(), key = mainOf(folder);
    save({ ...all, [key]: { ...(all[key] ?? { domain: '', shown: true }), ...change } });
  },
  drop(folder: string) {
    const { [mainOf(folder)]: _, ...rest } = saved();
    save(rest);
  },
  /** Karty do pokazania od razu po starcie. */
  cards: () => Object.fromEntries(Object.entries(saved()).filter(([, step]) => step.shown).map(([folder]) => [folder, { supabase: true }])),
};

type Status = { project: string; host: string | null; sender: string | null; localSite: boolean };
type Domain = { id: string; name: string; verified: boolean; dns: 'cloudflare' | 'vercel' | null };
type Details = Domain & { link: string | null; records: { kind: string; name: string; value: string; priority: number | null; found: boolean }[] };
type Resend = { connected: boolean; logged_in?: boolean; loggedIn?: boolean };

const Letter = () => <svg viewBox="0 0 20 15" aria-hidden><rect x="1" y="1" width="18" height="13" rx="2.5" /><path d="M2 3l8 5.5L18 3" /></svg>;

/** Trasa listu: cztery przystanki na jednej linii i koperta nad bieżącym. Zrobione, które można zmienić, są przyciskami. */
function Route({ at, moving, dns, change }: { at: number; moving: boolean; dns?: Domain['dns']; change: (() => void)[] }) {
  const stops: [string, ReactNode][] = [
    ['Resend', <Mark service="resend" />],
    [t('Domain', 'Domena', 'Dominio'), <b>@</b>],
    [dns === 'cloudflare' ? 'Cloudflare' : dns === 'vercel' ? 'Vercel' : 'DNS', dns ? <Mark service={dns} /> : <svg viewBox="0 0 20 20"><circle cx="10" cy="4" r="2.2" /><circle cx="4" cy="15.5" r="2.2" /><circle cx="16" cy="15.5" r="2.2" /><path d="M9 6l-4 7.4M11 6l4 7.4M6.2 15.5h7.6" /></svg>],
    ['Supabase', <Mark service="supabase" />],
  ];
  return (
    <ol className={moving ? 'mail-route moving' : 'mail-route'} style={{ '--at': Math.min(at, 4) - 1 } as CSSProperties}>
      <span className="letter" aria-hidden><Letter /></span>
      {stops.map(([label, icon], i) => {
        const n = i + 1;
        const edit = n < at && at <= 4 ? change[i] : undefined;
        const look = <><span className="stop">{icon}{n < at && <svg className="ok" viewBox="0 0 16 16"><path d="M4 8.5l2.7 2.5L12 5.5" /></svg>}</span><small>{label}</small></>;
        return (
          <li key={label} className={n < at ? 'past' : n === at ? 'here' : ''} aria-current={n === at ? 'step' : undefined}>
            {edit ? <button onClick={edit} title={t('Change', 'Zmień', 'Cambiar')} aria-label={`${label}: ${t('change', 'zmień', 'cambiar')}`}>{look}</button> : look}
          </li>
        );
      })}
    </ol>
  );
}

/** Liczy sekundy od ostatniego sprawdzenia, żeby było widać, że karta pracuje. */
function Ago({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const s = Math.max(0, Math.round((now - since) / 1000));
  return <span aria-hidden>{t(`Checked ${s} s ago`, `Sprawdzono ${s} s temu`, `Comprobado hace ${s} s`)}</span>;
}

export function SupabaseMail({ folder, id }: { folder: string; id: string }) {
  const [status, setStatus] = useState<Status | null>();
  const [open, setOpen] = useState(false);
  const [resend, setResend] = useState<Resend>();
  const [domains, setDomains] = useState<Domain[]>();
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
  // domena, dla której otwarto już stronę zatwierdzania, i chwila ostatniej odpowiedzi
  const [approved, setApproved] = useState('');
  const [checked, setChecked] = useState(0);
  const found = !!domain?.records.length && domain.records.every((r) => r.found);
  const asked = !!domain && (approved === domain.id || domain.records.some((r) => r.found));

  const run = (action: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    action().catch((e) => setError(String(e))).finally(() => setBusy(false));
  };
  const choose = (next?: Details) => {
    setDomain(next);
    setChecked(Date.now());
    if (mailSteps.get(folder)) mailSteps.set(folder, { domain: next?.id ?? '' });
  };
  const read = async () => {
    const found = await invoke<Status | null>('smtp_status', { folder });
    setStatus(found);
    if (found) setName((old) => old || found.project);
    if (found?.host) mailSteps.drop(folder);
    else if (found && mailSteps.get(folder)) {
      setOpen(true);
      await load();
    }
  };
  const load = async () => {
    const account = await invoke<Resend>('resend_status', { folder });
    setResend(account);
    if (!account.connected) return;
    const list = await invoke<Domain[]>('smtp_domains', { folder });
    setDomains(list);
    // wracamy do domeny wybranej przed zamknięciem karty albo programu
    const last = list.find((d) => d.id === mailSteps.get(folder)?.domain);
    if (last) choose(await invoke<Details>('smtp_domain', { folder, id: last.id }));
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
      invoke<Details>('smtp_domain', { folder, id: waiting }).then((now) => {
        if (stale) return;
        setDomain(now);
        setChecked(Date.now());
        setError('');
        if (now.verified && notifyOn()) alertUser(folder, now.name, 'wait', 'general', t('Domain is ready. Turn on sending.', 'Domena gotowa. Włącz wysyłanie.', 'Dominio listo. Activa el envío.'));
      }, (e) => !stale && setError(String(e)));
    }, 10_000);
    return () => {
      stale = true;
      clearInterval(timer);
    };
  }, [folder, waiting]);

  // rekordy dodane poza kartą: Resend sam by ich nie szukał, dopóki ktoś nie poprosi
  useEffect(() => {
    if (waiting && found) void invoke('smtp_domain_verify', { folder, id: waiting }).catch((e) => setError(String(e)));
  }, [folder, waiting, found]);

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
      choose();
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
    if (open || status?.host) mailSteps.drop(folder);
    else mailSteps.set(folder, { shown: true });
    setOpen(!open);
    if (!open) run(load);
  };
  const approve = (url?: string) =>
    run(async () => {
      if (url) await invoke('open_url', { url });
      setApproved(domain!.id);
      await invoke('smtp_domain_verify', { folder, id: domain!.id });
    });
  const enable = () =>
    run(async () => {
      try {
        await invoke('smtp_enable', { folder, domain: domain!.id, sender: `${local.trim()}@${domain!.name}`, name, seen: status!.host });
        setOpen(false);
        setDomain(undefined);
        setArrived(true);
      } finally {
        // po błędzie też: podsumowanie ma pokazywać to, co jest naprawdę
        await read();
      }
    });

  const at = arrived ? 5 : !resend?.connected || signing ? 1 : !domain ? 2 : !domain.verified ? 3 : 4;
  const use = (action: () => Promise<Details>) => run(async () => choose(await action()));

  if (status === null) return null;
  if (!status) return error ? <pre>{error}</pre> : <Row state="now" text={t('Checking e-mail settings…', 'Sprawdzam ustawienia maili…', 'Comprobando el correo…')} />;
  const sender = `${local.trim()}@${domain?.name}`;
  return (
    <>
      <Row
        state={status.host ? 'done' : 'wait'}
        text={status.host
          ? `${t('E-mails are sent from', 'Maile wychodzą z', 'Los correos se envían desde')} ${status.sender ?? status.host}`
          : t('Sign-in e-mails reach only your Supabase team', 'Maile logowania docierają tylko do Twojego zespołu w Supabase', 'Los correos de acceso solo llegan a tu equipo de Supabase')}
      >
        <button className={open ? 'mail-quiet' : 'action'} disabled={busy && !signing} onClick={toggle}>
          {open ? t('Cancel', 'Anuluj', 'Cancelar') : status.host ? t('Change', 'Zmień', 'Cambiar') : t('Turn on sending', 'Włącz wysyłanie', 'Activar envío')}
        </button>
      </Row>

      {((open && resend) || arrived) && (
        <section className="mail">
          <Route at={at} moving={busy || at === 3} dns={domain?.dns} change={[() => !busy && connect(true), () => !busy && choose()]} />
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
                <div className="mail-domains">
                  {domains?.map((d) => (
                    <button key={d.id} disabled={busy} onClick={() => use(() => invoke<Details>('smtp_domain', { folder, id: d.id }))}>
                      <span>{d.name}{d.dns && <Mark service={d.dns} />}</span>
                      <small className={d.verified ? 'ready' : undefined}>{d.verified ? t('ready', 'gotowa', 'listo') : t('needs DNS', 'czeka na DNS', 'falta DNS')}</small>
                    </button>
                  ))}
                  {domains && (
                    <form onSubmit={(e) => (e.preventDefault(), added.trim() && !busy && use(() => invoke<Details>('smtp_domain_add', { folder, name: added })))}>
                      <input aria-label={t('Another domain', 'Inna domena', 'Otro dominio')} placeholder={t('Another domain, e.g. example.com', 'Inna domena, np. example.com', 'Otro dominio, p. ej. example.com')} value={added} onChange={(e) => setAdded(e.target.value)} />
                      {added.trim() && <button className="mail-quiet" disabled={busy}>{t('Add', 'Dodaj', 'Añadir')}</button>}
                    </form>
                  )}
                </div>
                <p>{t('Not your domains?', 'To nie Twoje domeny?', '¿No son tus dominios?')} <button className="mail-link" disabled={busy} onClick={() => connect(true)}>{t('Use another Resend account', 'Użyj innego konta Resend', 'Usa otra cuenta de Resend')}</button></p>
              </>
            )}
            {at === 3 && domain && (
              <>
                <h4>{t(`Confirm that ${domain.name} is yours`, `Potwierdź, że ${domain.name} jest Twoja`, `Confirma que ${domain.name} es tuyo`)}</h4>
                {asked ? (
                  <p>{found
                    ? t('The records are in place. Resend is finishing its check, usually within a few minutes.', 'Rekordy są na miejscu. Resend kończy sprawdzanie, zwykle w kilka minut.', 'Los registros están en su sitio. Resend termina la comprobación, normalmente en unos minutos.')
                    : t('Waiting for the records. You can close this card and come back.', 'Czekam na rekordy. Możesz zamknąć kartę i wrócić.', 'Esperando los registros. Puedes cerrar la tarjeta y volver.')}</p>
                ) : (
                  <p>{domain.link
                    ? t('Your DNS provider will show the records to add. Approve them there.', 'Dostawca DNS pokaże rekordy do dodania. Zatwierdź je tam.', 'Tu proveedor de DNS mostrará los registros. Apruébalos allí.')
                    : t('Add these records at your DNS provider.', 'Dodaj te rekordy u dostawcy DNS.', 'Añade estos registros en tu proveedor de DNS.')}</p>
                )}
                {!domain.link && !found && <pre>{domain.records.filter((r) => !r.found).map((r) => `${r.kind}  ${r.name}\n${r.value}${r.priority === null ? '' : `  (${r.priority})`}`).join('\n\n')}</pre>}
                {asked ? (
                  <>
                    <ul className="mail-records">
                      {domain.records.map((r) => (
                        <li key={r.kind + r.name + r.value} className={r.found ? 'found' : undefined}>
                          <b>{r.kind}</b><span>{r.name}</span><small>{r.found ? t('found', 'znaleziony', 'encontrado') : t('waiting', 'czeka', 'en espera')}</small>
                        </li>
                      ))}
                      <li className={found ? 'busy' : undefined}>
                        <b>Resend</b><span>{t('confirms the domain', 'potwierdza domenę', 'confirma el dominio')}</span><small>{found ? t('checking', 'sprawdza', 'comprobando') : t('waiting', 'czeka', 'en espera')}</small>
                      </li>
                    </ul>
                    <p className="mail-foot">
                      <Ago since={checked} />
                      {domain.link && !found && <button className="mail-link" disabled={busy} onClick={() => approve(domain.link ?? undefined)}>{t('Open the approval page again', 'Otwórz zatwierdzanie ponownie', 'Abrir de nuevo la aprobación')}</button>}
                    </p>
                  </>
                ) : (
                  <button className="mail-go" disabled={busy} onClick={() => approve(domain.link ?? undefined)}>
                    {domain.link ? t('Approve in browser', 'Zatwierdź w przeglądarce', 'Aprobar en el navegador') : t('I added them', 'Rekordy dodane', 'Ya los añadí')}
                  </button>
                )}
              </>
            )}
            {at === 4 && (
              <>
                <h4>{t('This is how people will see it', 'Tak zobaczą to odbiorcy', 'Así lo verán los destinatarios')}</h4>
                <div className="mail-preview">
                  <i aria-hidden>{(name.trim()[0] ?? '?').toUpperCase()}</i>
                  <div>
                    <input className="who" aria-label={t('Sender name', 'Nazwa nadawcy', 'Nombre del remitente')} placeholder={t('Sender name', 'Nazwa nadawcy', 'Nombre del remitente')} value={name} onChange={(e) => setName(e.target.value)} />
                    <label><input aria-label={t('Sender address', 'Adres nadawcy', 'Dirección del remitente')} size={Math.max(local.length, 4)} value={local} onChange={(e) => setLocal(e.target.value)} />@{domain?.name}</label>
                    <span>{t('Confirm your e-mail address', 'Potwierdź swój adres e-mail', 'Confirma tu correo')}</span>
                  </div>
                </div>
                <p>{status.host
                  ? t(`Project ${status.project}: replaces ${status.host}. At least 30 e-mails an hour.`, `Projekt ${status.project}: zastąpi ${status.host}. Co najmniej 30 maili na godzinę.`, `Proyecto ${status.project}: reemplaza ${status.host}. Al menos 30 correos por hora.`)
                  : t(`Project ${status.project}, at least 30 e-mails an hour. The key goes straight to Supabase; nobody sees it.`, `Projekt ${status.project}, co najmniej 30 maili na godzinę. Klucz trafi prosto do Supabase i nikt go nie zobaczy.`, `Proyecto ${status.project}, al menos 30 correos por hora. La clave va directa a Supabase y nadie la ve.`)}</p>
                <button className="mail-go" disabled={busy || !local.trim() || !name.trim()} title={sender} onClick={enable}>
                  {status.host ? t('Replace and turn on', 'Zastąp i włącz', 'Reemplazar y activar') : t('Turn on sending', 'Włącz wysyłanie', 'Activar envío')}
                </button>
              </>
            )}
            {at === 5 && (
              <>
                <h4>{t('Delivered. Everyone will get your e-mails now.', 'Dojechało. Teraz Twoje maile dostanie każdy.', 'Ha llegado. Ahora todos recibirán tus correos.')}</h4>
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
