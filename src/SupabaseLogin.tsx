// Logowanie przez GitHub, Google, GitLab i Discord na karcie Supabase: aplikacja u dostawcy, klucze i zapis po Twoim kliknięciu.
import { useObservedCard } from './useObservedCard.ts';
import { invoke } from './invoke.ts';
import { Fragment, useEffect, useRef, useState } from 'react';
import { Row } from './Cloud.tsx';
import { icons, SupabaseStep } from './SupabaseStep.tsx';
import { t } from './i18n.ts';
import discordLogo from './logos/discord.svg';
import googleLogo from './logos/google.svg';
import { Mark } from './Mark.tsx';
import { mainOf, SOCIALS, type Social } from './state.ts';

/** Projekty i dostawcy, dla których karta ma od razu pokazać kroki, bo poprosił o nie użytkownik. */
export const loginAsked = new Map<string, Social[]>();

type Login = { enabled: boolean; clientId: string | null };
type Status = { project: string; callback: string; site: string | null; googleProject: string | null } & Record<Social, Login>;

/** Te usługi oddają klucze same albo w pliku; w pozostałych aplikację zakłada się ręcznie i klucze wkleja. */
const isAuto = (provider: Social) => provider === 'github' || provider === 'google';
const CONSOLE = 'https://console.cloud.google.com/auth/';

export function SupabaseLogin({ folder, id }: { folder: string; id: string }) {
  const [status, setStatus] = useState<Status | null>();
  const [open, setOpen] = useState<Social>();
  // `auto`: klucze ustawia Koordo (GitHub oddaje je samo, z Google bierze pobrany plik); `manual`: tylko GitHub; `keys`: zostaje je wkleić
  const [step, setStep] = useState<'auto' | 'manual' | 'keys'>('auto');
  // przeglądarka otwarta, czekamy na klucze
  const [waiting, setWaiting] = useState(false);
  const stopped = useRef(false);
  // pobrany plik z kluczem Google, już niepotrzebny
  const [file, setFile] = useState('');
  // konto Google Cloud z karty, jako adres kontaktowy do wklejenia
  const [email, setEmail] = useState('');
  const [client, setClient] = useState('');
  const [secret, setSecret] = useState('');
  const [copied, setCopied] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = (action: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    action().catch((e) => setError(String(e))).finally(() => setBusy(false));
  };
  const show = (provider: Social | undefined, now: Status) => {
    setOpen(provider);
    setStep(provider && !isAuto(provider) ? 'keys' : 'auto');
    setCopied('');
    setSecret('');
    setClient((provider && now[provider].clientId) ?? '');
  };
  const read = async () => {
    const found = await invoke<Status | null>('social_status', { folder });
    setStatus(found);
    if (found) show(loginAsked.get(mainOf(folder))?.find((provider) => !found[provider].enabled), found);
  };
  useEffect(() => run(read), [folder]);
  // zamknięta karta przestaje czekać na przeglądarkę
  useEffect(() => () => void invoke('social_cancel'), []);

  useObservedCard(folder, 'oauth', !!status);
  if (status === null) return null;
  if (!status) return error ? <pre>{error}</pre> : <Row state="now" text={t('Checking sign-in methods…', 'Sprawdzam metody logowania…', 'Comprobando los métodos de acceso…')} />;

  const visit = (url: string) => run(() => invoke('open_url', { url }));
  const home = status.site ?? new URL(status.callback).origin;
  const query = (values: Record<string, string>) => new URLSearchParams(values).toString();
  const google = (path: string) => `${CONSOLE}${path}${status.googleProject ? `?${query({ project: status.googleProject })}` : ''}`;
  const page = (provider: Social) => provider === 'github'
    ? `https://github.com/settings/applications/new?${query({ 'oauth_application[name]': status.project, 'oauth_application[url]': home, 'oauth_application[callback_url]': status.callback })}`
    : provider === 'google' ? google('clients/create')
    : provider === 'gitlab' ? 'https://gitlab.com/-/user_settings/applications'
    : 'https://discord.com/developers/applications';
  const appName = status.project.charAt(0).toUpperCase() + status.project.slice(1);
  const githubValues: [string, string][] = [['Application name', status.project], ['Homepage URL', home], ['Authorization callback URL', status.callback]];
  // nazwy pól jak w konsoli Google w tym języku
  const about: [string, string][] = [[t('App name', 'Nazwa aplikacji', 'Nombre de la aplicación'), appName], ...(email ? [[t('Contact information', 'Dane kontaktowe', 'Información de contacto'), email] as [string, string]] : [])];
  const redirect: [string, string] = [t('Authorized redirect URIs', 'Autoryzowane identyfikatory URI przekierowania', 'URIs de redireccionamiento autorizados'), status.callback];
  const copy = (label: string, value: string) => void navigator.clipboard?.writeText(value).then(() => setCopied(label), () => {});
  const stop = () => {
    stopped.current = true;
    if (waiting) void invoke('social_cancel');
  };
  const toggle = (provider: Social) => {
    loginAsked.delete(mainOf(folder));
    stop();
    setError('');
    setFile('');
    show(open === provider ? undefined : provider, status);
  };
  const create = (provider: Social) =>
    run(async () => {
      stopped.current = false;
      setWaiting(true);
      try {
        const seen = status[provider].clientId;
        if (provider === 'google') {
          copy(...redirect);
          // bez konta w gcloud zostaje wpisać adres samemu
          void invoke<{ account?: string }>('gcloud_status', { folder, login: false }).then((found) => setEmail(found.account ?? ''), () => {});
          await invoke('open_url', { url: page(provider) });
          const name = await invoke<string>('social_google', { folder, seen });
          await read();
          setFile(name);
        } else {
          await invoke('social_github', { folder, seen });
          await read();
        }
      } catch (e) {
        if (!stopped.current) throw e;
      } finally {
        setWaiting(false);
      }
    });
  const enable = (provider: Social) =>
    run(async () => {
      await invoke('social_enable', { folder, provider, client, secret, seen: status[provider].clientId });
      await read();
    });

  const addresses = (values: [string, string][]) => (
    <div className="mail-domains">
      {values.map(([label, value]) => (
        <button key={label} onClick={() => copy(label, value)}>
          <span>{label}<br />{value}</span>
          <small className={copied === label ? 'ready' : undefined}>{copied === label ? t('copied', 'skopiowano', 'copiado') : t('copy', 'kopiuj', 'copiar')}</small>
        </button>
      ))}
    </div>
  );
  const audience = (
    <>{t('Until you publish the app in Google, only testers you add can sign in.', 'Dopóki nie opublikujesz aplikacji w Google, zalogują się tylko dodani testerzy.', 'Hasta que publiques la aplicación en Google, solo podrán entrar los probadores que añadas.')}{' '}
      <button className="mail-link" disabled={busy} onClick={() => visit(google('audience'))}>{t('Open Audience', 'Otwórz Audience', 'Abrir Audience')}</button></>
  );

  return (
    <>
      {(Object.keys(SOCIALS) as Social[]).map((provider) => {
        const { enabled, clientId } = status[provider];
        const name = SOCIALS[provider];
        return (
          <Fragment key={provider}>
            <SupabaseStep pending={!enabled} icon={icons.key} title={<>{provider === 'github' || provider === 'gitlab' ? <Mark service={provider} /> : <img className="mark" src={provider === 'google' ? googleLogo : discordLogo} alt="" />}{t(`Sign-in with ${name}`, `Logowanie przez ${name}`, `Acceso con ${name}`)}</>}
              detail={enabled ? t('On', 'Włączone', 'Activado') : t('Off', 'Wyłączone', 'Desactivado')}>
              {enabled && open !== provider && (
                <button className="action quiet" disabled={busy} onClick={() => visit(`https://${id}.supabase.co/auth/v1/authorize?provider=${provider}`)}>{t('Try it', 'Wypróbuj', 'Probar')}</button>
              )}
              <button className={open === provider ? 'action quiet' : 'action'} disabled={busy && !(waiting && open === provider)} onClick={() => toggle(provider)}>
                {open === provider ? t('Cancel', 'Anuluj', 'Cancelar') : enabled ? t('Change', 'Zmień', 'Cambiar') : t('Turn on', 'Włącz', 'Activar')}
              </button>
            </SupabaseStep>

            {open === provider && (
              <section className="mail">
                <div className="mail-now" key={waiting ? 'waiting' : step} aria-live="polite">
                  {step === 'auto' && !waiting ? (
                    <>
                      <p>{provider === 'github'
                        ? t('You approve it in the browser and Koordo sets the keys in Supabase. The app only reads the e-mail address.', 'Zatwierdzisz w przeglądarce, a Koordo samo ustawi klucze w Supabase. Aplikacja odczyta tylko adres e-mail.', 'Lo apruebas en el navegador y Koordo pone las claves en Supabase. La aplicación solo lee el correo.')
                        : t('You download a key from Google and Koordo sets it in Supabase.', 'Pobierzesz klucz z Google, a Koordo samo ustawi go w Supabase.', 'Descargas una clave de Google y Koordo la pone en Supabase.')}</p>
                      <div className="mail-head">
                        <button className="mail-link" onClick={() => setStep('keys')}>{t('I already have an app', 'Mam już aplikację', 'Ya tengo una aplicación')}</button>
                        <button className="mail-go" disabled={busy} onClick={() => create(provider)}>{t(`Connect ${name}`, `Połącz z ${name === 'GitHub' ? 'GitHubem' : 'Google'}`, `Conectar ${name}`)}</button>
                      </div>
                    </>
                  ) : step === 'auto' ? (
                    <>
                      <h4>{t('Finish in your browser', 'Dokończ w przeglądarce', 'Termina en el navegador')}</h4>
                      {provider === 'github'
                        ? <p>{t('Click the green button on GitHub. If the name is taken, change it there.', 'Kliknij zielony przycisk na GitHubie. Jeśli nazwa jest zajęta, zmień ją tam.', 'Pulsa el botón verde en GitHub. Si el nombre está ocupado, cámbialo allí.')}</p>
                        : <>
                          <p>1. {t('If Google asks about the app first, paste these values, pick your address from the list and choose “External”.', 'Jeśli Google najpierw pyta o aplikację, wklej te wartości, wybierz swój adres z listy i zaznacz „Z zewnątrz” (External).', 'Si Google pregunta antes por la aplicación, pega estos valores, elige tu dirección de la lista y marca «Externo» (External).')}</p>
                          {addresses(about)}
                          <p>2. {t('Then create the key: type “Web application”, this address and “Create”.', 'Potem utwórz klucz: typ „Aplikacja internetowa” (Web application), ten adres i „Utwórz”.', 'Después crea la clave: tipo «Aplicación web» (Web application), esta dirección y «Crear».')}{' '}
                            <button className="mail-link" onClick={() => void invoke('open_url', { url: page('google') }).catch((e) => setError(String(e)))}>{t('Open this page', 'Otwórz tę stronę', 'Abrir esta página')}</button></p>
                          {addresses([redirect])}
                          <p>3. {t('Click “Download JSON”. Koordo takes the key from the file by itself.', 'Pobierz plik JSON (Download JSON). Koordo samo weźmie z niego klucz.', 'Descarga el archivo JSON (Download JSON). Koordo tomará la clave por sí solo.')}</p>
                          <button className="mail-link" onClick={() => (stop(), setStep('keys'))}>{t('Paste the keys instead', 'Wolę wkleić klucze', 'Prefiero pegar las claves')}</button>
                        </>}
                    </>
                  ) : step === 'manual' ? (
                    <>
                      <h4>{t(`Create an app in ${name}`, `Utwórz aplikację w ${name}`, `Crea una aplicación en ${name}`)}</h4>
                      <p>{t('Check that the form has these values, then click “Register application”. Next click “Generate a new client secret”.', 'Sprawdź, czy formularz ma te wartości, i kliknij „Register application”. Potem kliknij „Generate a new client secret”.', 'Comprueba que el formulario tenga estos valores y pulsa «Register application». Después pulsa «Generate a new client secret».')}</p>
                      {addresses(githubValues)}
                      <p>{t('Already have the keys?', 'Masz już klucze?', '¿Ya tienes las claves?')} <button className="mail-link" onClick={() => setStep('keys')}>{t('Paste them', 'Wklej je', 'Pégalas')}</button></p>
                      <button className="mail-go" disabled={busy} onClick={() => (visit(page(provider)), setStep('keys'))}>{t(`Open ${name}`, `Otwórz ${name}`, `Abrir ${name}`)}</button>
                    </>
                  ) : (
                    <>
                      {!isAuto(provider) && (
                        <>
                          <h4>{t(`Create an app in ${name}`, `Utwórz aplikację w ${name}`, `Crea una aplicación en ${name}`)}</h4>
                          <p>{provider === 'gitlab'
                            ? t('Click “Add new application” and paste these values. Leave “Confidential” on, check “read_user” and save.', 'Kliknij „Add new application” i wklej te wartości. Zostaw zaznaczone „Confidential”, zaznacz „read_user” i zapisz.', 'Pulsa «Add new application» y pega estos valores. Deja marcado «Confidential», marca «read_user» y guarda.')
                            : t('Click “New Application” and enter the name. Then in “OAuth2” click “Add Redirect”, paste the address and save.', 'Kliknij „New Application” i podaj nazwę. Potem w „OAuth2” kliknij „Add Redirect”, wklej adres i zapisz.', 'Pulsa «New Application» y escribe el nombre. Luego en «OAuth2» pulsa «Add Redirect», pega la dirección y guarda.')}{' '}
                            <button className="mail-link" disabled={busy} onClick={() => visit(page(provider))}>{t(`Open ${name}`, `Otwórz ${name}`, `Abrir ${name}`)}</button></p>
                          {addresses([[provider === 'gitlab' ? 'Name' : 'Application name', appName], [provider === 'gitlab' ? 'Redirect URI' : 'Redirects', status.callback]])}
                        </>
                      )}
                      <div className="mail-head">
                        <h4>{t(`Paste the keys from ${name}`, `Wklej klucze z ${name}`, `Pega las claves de ${name}`)}</h4>
                        {isAuto(provider) && <div className="supabase-controls"><button className="action quiet" disabled={busy} onClick={() => setStep('auto')}>{t('Back', 'Wstecz', 'Atrás')}</button></div>}
                      </div>
                      <div className="mail-from">
                        <label>
                          {provider === 'gitlab' ? 'Application ID' : 'Client ID'}
                          <input aria-label="Client ID" autoComplete="off" spellCheck={false} value={client} onChange={(e) => setClient(e.target.value)} />
                        </label>
                        <label>
                          {provider === 'gitlab' ? 'Secret' : 'Client Secret'}
                          <input aria-label="Client Secret" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />
                        </label>
                      </div>
                      <p>{clientId && t('This replaces the current keys. ', 'To zastąpi obecne klucze. ', 'Esto reemplaza las claves actuales. ')}{t('The secret goes straight to Supabase. Agents do not see it.', 'Klucz trafi prosto do Supabase. Agenci go nie widzą.', 'La clave va directa a Supabase. Los agentes no la ven.')}</p>
                      {provider === 'google' ? <p>{audience}</p>
                        : provider === 'github' && <p>{t('No app yet?', 'Nie masz jeszcze aplikacji?', '¿Aún no tienes una aplicación?')} <button className="mail-link" onClick={() => setStep('manual')}>{t('Create it by hand', 'Utwórz ją ręcznie', 'Créala a mano')}</button></p>}
                      <button className="mail-go" disabled={busy || !client.trim() || !secret.trim()} onClick={() => enable(provider)}>{t(`Turn on ${name}`, `Włącz ${name}`, `Activar ${name}`)}</button>
                    </>
                  )}
                </div>
              </section>
            )}
            {provider === 'google' && file && !open && (
              <section className="mail"><div className="mail-now">
                <p>{t(`Delete ${file} from Downloads, because it contains the key.`, `Usuń z Pobranych plik ${file}, bo zawiera klucz.`, `Borra ${file} de Descargas, porque contiene la clave.`)} {audience}</p>
              </div></section>
            )}
          </Fragment>
        );
      })}
      {error && <pre>{error}</pre>}
    </>
  );
}
