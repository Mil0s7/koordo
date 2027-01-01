import { rendered } from './diagnostics.ts';
// Karta Cloudflare w czacie, jak kroki agenta: logowanie, konfiguracja i wdrożenie po Twoim kliknięciu.
import { invoke } from './invoke.ts';
import { useEffect, useState } from 'react';
import { CardHeader, IntegrationCard } from './IntegrationCard.tsx';
import { SignInWait, useAccount } from './Account.tsx';
import { Avatar, Web } from './Chat.tsx';
import { NpmFix } from './NpmFix.tsx';
import { t } from './i18n.ts';
import { KeyStep } from './KeyStep.tsx';
import { Mark } from './Mark.tsx';
import { icons, SupabaseStep } from './SupabaseStep.tsx';

type Status = { config: boolean; turnstile: boolean; loggedIn: boolean; email: string | null; authType?: string | null; url: string | null; connect: string | null };
type Deploy = { ok: boolean; url: string | null; log: string };
type State = 'done' | 'now' | 'wait' | 'failed';

export function Row({ state, text, time, children }: { state: State; text: React.ReactNode; time?: string; children?: React.ReactNode }) {
  return (
    <div className="row">
      {/* długi napis bywa ucięty, całość widać po najechaniu */}
      <div className={`step ${state}`} title={typeof text === 'string' ? text : undefined}>
        {state === 'done' ? (
          <svg viewBox="0 0 16 16"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
        ) : state === 'failed' ? (
          <svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        ) : state === 'now' ? (
          <span className="dots"><i /><i /><i /></span>
        ) : (
          <i className="todo" />
        )}
        {time && <time>{time}</time>}
        <span className={state === 'now' ? 'shimmer' : undefined}>{text}</span>
      </div>
      {children}
    </div>
  );
}

/** `busy`: agenci pracują, więc pliki mogą być w połowie zmiany. */
export function Cloud({ folder, auto, mcpEnabled, busy, close }: { folder: string; auto?: boolean; mcpEnabled: boolean; busy: boolean; close: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [doing, setDoing] = useState<'' | 'login' | 'deploy'>('');
  const [failed, setFailed] = useState<{ step: 'login' | 'deploy'; log: string }>();
  const [guide, setGuide] = useState<boolean>();
  // czy agenci dostaną narzędzia Cloudflare; `undefined`: jeszcze sprawdzam
  const [mcp, setMcp] = useState<boolean>();
  const [refresh, setRefresh] = useState(0);
  const [statusError, setStatusError] = useState('');
  const [retryMcp, setRetryMcp] = useState(0);
  // klucze z .env są tylko u Ciebie; budowanie z GitHuba ich nie ma, wdrożenie stąd tak (krok znika po wdrożeniu)
  const [keys, setKeys] = useState<string[]>([]);
  useEffect(() => void invoke<string[]>('cloud_env_names', { folder }).then(setKeys, () => {}), [folder]);
  // prywatne zmienne z .env, których Worker nie ma jako sekretów; idą do ustawień Cloudflare, nie do repozytorium
  const [secrets, setSecrets] = useState<string[]>([]);
  useEffect(() => void invoke<string[]>('cloud_secret_names', { folder }).then(setSecrets, () => {}), [folder]);
  const [sending, setSending] = useState(false);
  const sendSecrets = () => {
    setSending(true);
    invoke('cloud_send_secrets', { folder, names: secrets })
      .then(() => setSecrets([]), (error) => setFailed({ step: 'deploy', log: String(error) }))
      .finally(() => setSending(false));
  };
  const [accountSelected, use] = useAccount('cloudflare', folder);
  const chosen = accountSelected || !!auto || mcpEnabled || !!status?.config || !!status?.turnstile;

  // po pracy agentów mógł pojawić się plik wrangler
  useEffect(() => {
    if (doing === 'login') return;
    setStatusError('');
    let active = true;
    invoke<Status>('cloud_status', { folder }).then(
      (next) => {
        if (!active) return;
        setStatus(next);
      },
      (error) => {
        if (active) {
          setStatus(undefined);
          setMcp(undefined);
          setStatusError(String(error));
        }
      },
    );
    return () => { active = false; };
  }, [folder, busy, refresh, doing === 'login']);

  // przy pierwszym użyciu narzędzie Cloudflare dopiero się pobiera, co potrafi trwać minuty
  const waiting = doing === 'login' || (!status && !statusError);
  const [fetching, setFetching] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void invoke<boolean>('cloud_fetching').then(setFetching, () => {}), 3000);
    return () => { clearInterval(timer); setFetching(false); };
  }, [waiting]);

  // Wybór konta na karcie włącza MCP. Otwarcie istniejącej integracji tylko pokazuje jej stan.
  useEffect(() => {
    if (!status?.loggedIn || !accountSelected) return;
    window.dispatchEvent(new CustomEvent('cloud-signed-in', { detail: { folder } }));
    window.dispatchEvent(new Event('project-changed'));
  }, [folder, status?.loggedIn, accountSelected]);

  const checkAccount = status?.loggedIn && chosen;
  useEffect(() => {
    if (!checkAccount) return;
    let active = true;
    setMcp(undefined);
    invoke<boolean>('cloud_mcp', { folder }).catch(() => false).then((ok) => {
      if (active) setMcp(ok);
    });
    return () => { active = false; };
  }, [folder, checkAccount, status?.email, retryMcp]);


  const run = (step: 'login' | 'deploy', action: () => Promise<void>) => {
    setDoing(step);
    setFailed(undefined);
    action()
      .catch((error) => setFailed({ step, log: String(error) }))
      .finally(() => setDoing(''));
  };
  const login = () => {
    setStatus(undefined);
    setMcp(undefined);
    setGuide(undefined);
    run('login', async () => {
      // wynik od ręki nie zdążyłby zmienić `doing`, a stan konta i tak trzeba odczytać od nowa
      await invoke('cloud_login', { folder }).finally(() => setRefresh((n) => n + 1));
      use();
    });
  };
  const deploy = () =>
    run('deploy', async () => {
      const result = await invoke<Deploy>('cloud_deploy', { folder });
      if (!result.ok) return setFailed({ step: 'deploy', log: result.log });
      setStatus((old) => old && { ...old, url: result.url ?? '' });
      window.dispatchEvent(new Event('project-changed'));
      setKeys([]);
      window.dispatchEvent(new CustomEvent('deployed', { detail: { folder } }));
      // chwila na zobaczenie ptaszka; potem stan i link i tak są po prawej
      setTimeout(close, 4000);
    });

  return (
    <article className="message" data-card="cloud">
      <Avatar name="koordo" color="" />
      <div className="body">
        <CardHeader />
        <IntegrationCard className="supabase-card">
          <div className="title">
            <Mark service="cloudflare" />
            Cloudflare
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>

          {waiting && fetching ? (
            <Row state="now" text={t('Downloading the Cloudflare tool, only the first time…', 'Pobieram narzędzie Cloudflare, tylko za pierwszym razem…', 'Descargando la herramienta de Cloudflare, solo la primera vez…')} />
          ) : doing === 'login' ? (
            <SignInWait service="cloudflare" />
          ) : !status && !statusError ? (
            <Row state="now" text={t('Checking sign-in…', 'Sprawdzam logowanie…', 'Comprobando la sesión…')} />
          ) : !status ? (
            <SupabaseStep pending icon={icons.alert} title={t('Account', 'Konto', 'Cuenta')} detail={t('Could not check the account', 'Nie udało się sprawdzić konta', 'No se pudo comprobar la cuenta')}>
              <button className="action" onClick={() => setRefresh((n) => n + 1)}>
                {t('Try again', 'Ponów', 'Reintentar')}
              </button>
            </SupabaseStep>
          ) : status.loggedIn ? (
            // zwykłe logowanie to OAuth; inne (np. token) warto pokazać
            <SupabaseStep pending={!chosen} icon={icons.person} title={t('Account', 'Konto', 'Cuenta')}
              detail={[status.email ?? t('email unavailable', 'e-mail niedostępny', 'correo no disponible'), status.authType !== 'OAuth' && status.authType].filter(Boolean).join(' · ')}>
              <button className="action quiet" onClick={login}>
                {t('Another account', 'Inne konto', 'Otra cuenta')}
              </button>
              {!chosen && (
                <button className="action" onClick={use}>
                  {t('Use this one', 'Użyj tego', 'Usar esta')}
                </button>
              )}
            </SupabaseStep>
          ) : (
            <SupabaseStep pending icon={failed?.step === 'login' ? icons.alert : icons.person} title={t('Account', 'Konto', 'Cuenta')}
              detail={failed?.step === 'login' ? t('Sign-in failed', 'Logowanie nie wyszło', 'No se pudo iniciar sesión') : t('Not signed in', 'Nie zalogowano', 'Sin iniciar sesión')}>
              <button className="action" onClick={login}>
                {t('Sign in', 'Zaloguj', 'Iniciar sesión')}
              </button>
            </SupabaseStep>
          )}

          {checkAccount &&
            (mcp === undefined ? (
              <Row state="now" text={t('Checking agent access…', 'Sprawdzam dostęp agentów…', 'Comprobando el acceso de agentes…')} />
            ) : (
              <SupabaseStep pending={!mcp} icon={icons.alert} title={t('Agent access', 'Dostęp agentów', 'Acceso de agentes')}
                detail={mcp ? 'Cloudflare MCP' : t('The Cloudflare MCP does not answer', 'MCP Cloudflare nie odpowiada', 'El MCP de Cloudflare no responde')}>
                {!mcp && (
                  <button className="action" onClick={() => setRetryMcp((n) => n + 1)}>
                    {t('Check', 'Sprawdź', 'Comprobar')}
                  </button>
                )}
              </SupabaseStep>
            ))}

          {/* klucza wklejonego w zmiennej wrangler nie unieważni */}
          {checkAccount && mcp !== undefined && (!status.authType || status.authType === 'OAuth') && <KeyStep service="cloudflare" title="Cloudflare" folder={folder} again={login} />}

          {/* bez odpowiedzi nie wiemy, co już jest zrobione, więc nie zgadujemy */}
          {status && checkAccount && mcp !== undefined && (status.config || status.turnstile ? (
            <SupabaseStep title={t('Project', 'Projekt', 'Proyecto')}
              detail={[status.config && t('Configured', 'Skonfigurowany', 'Configurado'), status.turnstile && 'Turnstile'].filter(Boolean).join(' · ')} />
          ) : busy ? (
            <Row state="now" text={t('The team prepares wrangler.jsonc', 'Zespół przygotuje wrangler.jsonc', 'El equipo prepara wrangler.jsonc')} />
          ) : (
            <SupabaseStep pending icon={icons.folder} title={t('Project', 'Projekt', 'Proyecto')} detail={t('The team prepares wrangler.jsonc', 'Zespół przygotuje wrangler.jsonc', 'El equipo prepara wrangler.jsonc')} />
          ))}

          {status && (!status.turnstile || status.config) && checkAccount && mcp !== undefined && <>
          {status.connect && (
            <SupabaseStep pending={!auto || guide !== undefined} icon={icons.upload} title={t('Deploy after a push', 'Wdrażanie po pushu', 'Desplegar tras un push')}
              detail={guide === undefined
                ? auto ? t('On, from GitHub', 'Włączone, z GitHuba', 'Activado, desde GitHub') : t('Off', 'Wyłączone', 'Desactivado')
                : guide
                  ? t('Connect this repository under Settings → Builds.', 'Połącz repozytorium w Settings → Builds.', 'Conecta el repositorio en Settings → Builds.')
                  : t('Disconnect the repository under Settings → Builds.', 'Odłącz repozytorium w Settings → Builds.', 'Desconecta el repositorio en Settings → Builds.')}>
              {guide === undefined ? (
                <button className="action quiet" onClick={() => {
                  setFailed(undefined);
                  setGuide(!auto);
                  void invoke('open_url', { url: status.connect }).catch((error) => {
                    setGuide(undefined);
                    setFailed({ step: 'deploy', log: String(error) });
                  });
                }}>{auto ? t('Turn off', 'Wyłącz', 'Desactivar') : t('Turn on', 'Włącz', 'Activar')}</button>
              ) : <>
                <button className="action quiet" onClick={() => setGuide(undefined)}>{t('Cancel', 'Anuluj', 'Cancelar')}</button>
                <button className="action" onClick={() => {
                  window.dispatchEvent(new CustomEvent('connected', { detail: { folder, host: 'Cloudflare', enabled: guide } }));
                  setGuide(undefined);
                }}>{t('Confirm', 'Potwierdź', 'Confirmar')}</button>
              </>}
            </SupabaseStep>
          )}

          {secrets.length > 0 && doing !== 'deploy' && status.config && (
            <SupabaseStep pending icon={icons.key} title={t('Secrets from .env', 'Sekrety z .env', 'Secretos de .env')} detail={`${t('Missing in Cloudflare', 'Brakuje w Cloudflare', 'Faltan en Cloudflare')}: ${secrets.join(', ')}`}>
              <button className="action" disabled={busy || sending} onClick={sendSecrets}>
                {t('Send', 'Wyślij', 'Enviar')}
              </button>
            </SupabaseStep>
          )}

          {doing === 'deploy' ? (
            <Row state="now" text={t('Running checks and deploying…', 'Sprawdzam i wdrażam…', 'Ejecutando comprobaciones y desplegando…')} />
          ) : (
            <SupabaseStep pending={status.url === null || !!failed} icon={failed ? icons.alert : icons.upload} title={t('Site', 'Strona', 'Sitio')}
              detail={<>
                {failed?.step === 'deploy' ? t('Deployment failed', 'Wdrożenie nie wyszło', 'El despliegue falló')
                  : busy ? t('Waiting for the team to finish', 'Czekam, aż zespół skończy', 'Esperando a que termine el equipo')
                  : status.url !== null ? t('Deployed', 'Wdrożona', 'Desplegado') : t('Not deployed yet', 'Jeszcze nie wdrożona', 'Aún sin desplegar')}
                {/* budowanie z GitHuba nie widzi .env */}
                {keys.length > 0 && status.config && status.connect && (
                  <details>
                    <summary>{t('Only “Deploy” adds the .env keys', 'Tylko „Wdróż” dodaje klucze z .env', 'Solo «Desplegar» añade las claves de .env')} ({keys.length})</summary>
                    {keys.map((key) => <code key={key}>{key}</code>)}
                  </details>
                )}
              </>}>
              {status.url && <Web url={status.url} />}
              {status.config && (
                <button className="action" disabled={busy} onClick={deploy}>
                  {t('Deploy', 'Wdróż', 'Desplegar')}
                </button>
              )}
            </SupabaseStep>
          )}
          </>}

          {statusError && <pre ref={el => rendered(el)}>{statusError}</pre>}
          {failed && <pre ref={(el) => { rendered(el); if (el) el.scrollTop = el.scrollHeight; }}>{failed.log}</pre>}
          {failed?.step === 'deploy' && <NpmFix folder={folder} log={failed.log} retry={deploy} />}
        </IntegrationCard>
      </div>
    </article>
  );
}
