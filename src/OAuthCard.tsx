// Karta Resend, Stripe, 21st.dev i Neon w czacie: logowanie przez przeglądarkę i agenci tego projektu dostają narzędzia usługi.
import { invoke } from './invoke.ts';
import { Fragment, useEffect, useState } from 'react';
import { CardHeader, IntegrationCard } from './IntegrationCard.tsx';
import { Avatar, Web } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { SignInWait } from './Account.tsx';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';
import { icons, SupabaseStep } from './SupabaseStep.tsx';

export type OAuthService = 'resend' | 'stripe' | 'magic' | 'neon' | 'meshy';
const TITLES: Record<OAuthService, string> = { resend: 'Resend', stripe: 'Stripe', magic: '21st.dev', neon: 'Neon', meshy: 'Meshy AI' };
const PANELS: Record<OAuthService, string> = { resend: 'https://resend.com/emails', stripe: 'https://dashboard.stripe.com', magic: 'https://21st.dev', neon: 'https://console.neon.tech', meshy: 'https://www.meshy.ai' };

type Status = { connected: boolean; loggedIn: boolean; sender?: string | null; accountKey?: string | null };

function Account({ service, folder, status, connect, login }: { service: OAuthService; folder: string; status: Status; connect: () => void; login: () => void }) {
  // 21st.dev podaje e-mail konta, a Resend nie, więc tam poznaje się je po domenach
  const [name, setName] = useState('');
  const known = service === 'magic' || (service === 'resend' && status.connected);
  useEffect(() => {
    if (!known) return;
    let stale = false;
    const ask = service === 'magic'
      ? invoke<string | null>('magic_email').then((email) => email ?? '')
      : invoke<{ name: string }[]>('smtp_domains', { folder }).then((all) => all.map((d) => d.name).join(', '));
    ask.then((found) => !stale && setName(found), () => {});
    return () => {
      stale = true;
    };
  }, [known, service, folder]);
  return (
    <SupabaseStep pending={!status.connected} icon={icons.person} title={t('Account', 'Konto', 'Cuenta')} detail={name || t('Signed in', 'Zalogowano', 'Sesión iniciada')}>
      <button className="action quiet" onClick={login}>
        {t('Another account', 'Inne konto', 'Otra cuenta')}
      </button>
      {!status.connected && (
        <button className="action" onClick={connect}>
          {t('Use this one', 'Użyj tego', 'Usar esta')}
        </button>
      )}
    </SupabaseStep>
  );
}

type Domain = { id: string; name: string; verified: boolean };
type Dns = { id: string; link: string | null; records: { kind: string; name: string; value: string; priority: number | null }[] };

/** Domeny, którym brakuje rekordów DNS: zatwierdzasz je u dostawcy, a karta sama sprawdza, czy już działają. */
function Domains({ folder }: { folder: string }) {
  const [domains, setDomains] = useState<Domain[]>([]);
  // domena, która czekała przy otwartej karcie, zostaje na niej z ptaszkiem
  const [seen, setSeen] = useState<string[]>([]);
  const [dns, setDns] = useState<Dns>();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const pending = domains.some((d) => !d.verified);
  useEffect(() => {
    let stale = false;
    let left = 12;
    const read = () => invoke<Domain[]>('smtp_domains', { folder }).then((all) => {
      if (stale) return;
      setDomains(all);
      setSeen((old) => [...new Set([...old, ...all.filter((d) => !d.verified).map((d) => d.id)])]);
    }, () => {});
    void read();
    // agent mógł dopiero zacząć dodawać domenę, więc przez pierwsze 2 minuty pytamy także wtedy, gdy nic nie czeka
    const timer = setInterval(() => (pending || left-- > 0) && void read(), 10_000);
    window.addEventListener('focus', read);
    return () => {
      stale = true;
      clearInterval(timer);
      window.removeEventListener('focus', read);
    };
  }, [folder, pending]);
  const approve = async (id: string) => {
    setBusy(id);
    setError('');
    try {
      const found = await invoke<Dns>('smtp_domain', { folder, id });
      setDns(found);
      if (found.link) await invoke('open_url', { url: found.link });
      await invoke('smtp_domain_verify', { folder, id });
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy('');
    }
  };
  return (
    <>
      {domains.filter((d) => seen.includes(d.id)).map((d) => {
        const opened = !d.verified && dns?.id === d.id ? dns : undefined;
        return (
          <Fragment key={d.id}>
            <SupabaseStep pending={!d.verified} icon={icons.shield} title={`${t('DNS records', 'Rekordy DNS', 'Registros DNS')}: ${d.name}`}
              detail={<span role="status">{d.verified
                ? t('Confirmed', 'Potwierdzone', 'Confirmados')
                : opened
                  ? opened.link
                    ? t('Approve them in the browser. I check every 10 seconds.', 'Zatwierdź je w przeglądarce. Sprawdzam co 10 sekund.', 'Apruébalos en el navegador. Compruebo cada 10 segundos.')
                    : t('Add these records at your DNS provider. I check every 10 seconds.', 'Dodaj te rekordy u dostawcy DNS. Sprawdzam co 10 sekund.', 'Añade estos registros en tu proveedor de DNS. Compruebo cada 10 segundos.')
                  : t('Waiting for your approval', 'Czekają na Twoje zatwierdzenie', 'Esperan tu aprobación')}</span>}>
              {!d.verified && (
                <button className={busy === d.id ? 'action spinning' : 'action'} disabled={!!busy} aria-busy={busy === d.id} onClick={() => approve(d.id)}>
                  {opened && !opened.link ? t('Check', 'Sprawdź', 'Comprobar') : t('Approve', 'Zatwierdź', 'Aprobar')}
                </button>
              )}
            </SupabaseStep>
            {opened && !opened.link && <pre>{opened.records.map((r) => `${r.kind}  ${r.name}\n${r.value}${r.priority === null ? '' : `  (${r.priority})`}`).join('\n\n')}</pre>}
          </Fragment>
        );
      })}
      {error && <pre role="alert">{error}</pre>}
    </>
  );
}

export function OAuthCard({ service, folder, mcpEnabled, close }: { service: OAuthService; folder: string; mcpEnabled: boolean; close: () => void }) {
  const title = TITLES[service];
  const [status, setStatus] = useState<Status>();
  // strona zgody, na którą czekamy
  const [waiting, setWaiting] = useState('');
  const [error, setError] = useState('');

  const read = async () => {
    try {
      // Starsze wersje aplikacji desktopowej zwracają logged_in.
      const result = await invoke<Status & { logged_in?: boolean }>(`${service}_status`, { folder });
      setStatus({ ...result, loggedIn: result.connected || (result.loggedIn ?? result.logged_in ?? false) });
    } catch (e) {
      setStatus(undefined);
      setError(String(e));
    }
  };
  useEffect(() => void read(), [service, folder]);
  // zamknięta karta przestaje czekać na przeglądarkę
  useEffect(() => () => void invoke('oauth_login_cancel', { service }), [service]);

  const linked = () => {
    window.dispatchEvent(new Event('project-changed'));
    window.dispatchEvent(new CustomEvent('oauth-linked', { detail: { folder, service, title } }));
  };
  const run = (action: () => Promise<unknown>, done?: () => void) => {
    setError('');
    action()
      .then(() => done?.())
      .catch((e) => setError(String(e)))
      .finally(async () => {
        await read();
        setWaiting('');
      });
  };
  const login = () =>
    run(async () => {
      const url = await invoke<string>('oauth_login_start', { service });
      setWaiting(url);
      await invoke('open_url', { url });
      await invoke('oauth_login_wait', { service, folder });
    }, linked);

  return (
    <article className="message" data-card={service}>
      <Avatar name="koordo" color="" />
      <div className="body">
        <CardHeader />
        <IntegrationCard className="supabase-card">
          <div className="title">
            <Mark service={service} />
            {title}
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>

          {service === 'meshy' && <p className="gcloud-warning">{t('Meshy creates 3D models from text or images. Generation can spend account credits. Signing in again disconnects other projects.', 'Meshy tworzy modele 3D z tekstu lub obrazów. Generowanie może zużywać kredyty konta. Ponowne logowanie odłącza inne projekty.', 'Meshy crea modelos 3D a partir de texto o imágenes. Generar puede consumir créditos. Volver a iniciar sesión desconecta otros proyectos.')}</p>}
          {service === 'stripe' && status && (
            <p className="gcloud-warning">{t('Agents can do whatever you allow on the Stripe page. Choose a sandbox there, not live mode. Signing in again disconnects your other projects.', 'Agenci mogą zrobić wszystko, na co pozwolisz na stronie Stripe. Wybierz tam piaskownicę (sandbox), nie tryb live. Ponowne logowanie odłącza Twoje inne projekty.', 'Los agentes pueden hacer todo lo que permitas en la página de Stripe. Elige allí un entorno de prueba (sandbox), no el modo live. Volver a iniciar sesión desconecta tus otros proyectos.')}</p>
          )}

          {!status && error ? (
            <SupabaseStep pending icon={icons.alert} title={t('Account', 'Konto', 'Cuenta')} detail={t('Could not check the account', 'Nie udało się sprawdzić konta', 'No se pudo comprobar la cuenta')}>
              <button className="action" onClick={() => { setError(''); void read(); }}>
                {t('Try again', 'Ponów', 'Reintentar')}
              </button>
            </SupabaseStep>
          ) : !status ? (
            <Row state="now" text={t('Checking sign-in…', 'Sprawdzam logowanie…', 'Comprobando la sesión…')} />
          ) : waiting ? (
            <SignInWait service={service} url={waiting} />
          ) : status.loggedIn ? (
            <>
              <Account key={status.accountKey} service={service} folder={folder} status={status} connect={() => run(() => invoke('oauth_connect', { service, folder }), linked)} login={login} />
              {status.connected && <>
                <SupabaseStep title={t('Project', 'Projekt', 'Proyecto')} detail={status.sender ? `${t('Sender', 'Nadawca', 'Remitente')}: ${status.sender}` : t('Connected', 'Połączony', 'Conectado')}>
                  <Web url={PANELS[service]} />
                  <button className="action" onClick={() => run(() => invoke('oauth_disconnect', { service, folder }), () => window.dispatchEvent(new Event('project-changed')))}>
                    {t('Disconnect', 'Rozłącz', 'Desconectar')}
                  </button>
                </SupabaseStep>
                <SupabaseStep pending={!mcpEnabled} icon={icons.bolt} title={t('Agent access', 'Dostęp agentów', 'Acceso de agentes')}
                  detail={mcpEnabled ? `${title} MCP` : `${title} MCP: ${t('off', 'wyłączone', 'desactivado')}`} />
                {service === 'resend' && <Domains folder={folder} />}
              </>}
            </>
          ) : (
            <SupabaseStep pending icon={error ? icons.alert : icons.person} title={t('Account', 'Konto', 'Cuenta')}
              detail={error ? t('Sign-in failed', 'Logowanie nie wyszło', 'No se pudo iniciar sesión') : t('Not signed in', 'Nie zalogowano', 'Sin iniciar sesión')}>
              <button className="action" onClick={login}>
                {t('Sign in', 'Zaloguj', 'Iniciar sesión')}
              </button>
            </SupabaseStep>
          )}

          {error && <pre>{error}</pre>}
        </IntegrationCard>
      </div>
    </article>
  );
}
