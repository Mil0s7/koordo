// Karta Cloudflare w czacie, jak kroki agenta: logowanie, konfiguracja i wdrożenie po Twoim kliknięciu.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { IntegrationCard } from './IntegrationCard.tsx';
import { AccountRow, useAccount } from './Account.tsx';
import { Avatar, Web } from './Chat.tsx';
import { NpmFix } from './NpmFix.tsx';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';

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
      await invoke('cloud_login', { folder });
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
        <header>
          <strong>koordo</strong>
        </header>
        <IntegrationCard>
          <div className="title">
            <Mark service="cloudflare" />
            Cloudflare
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>

          {doing === 'login' ? (
            <Row state="now" text={t('Finish signing in in your browser…', 'Dokończ logowanie w przeglądarce…', 'Termina de iniciar sesión en el navegador…')} />
          ) : !status && statusError ? (
            <Row state="failed" text={t('Could not check the account', 'Nie udało się sprawdzić konta', 'No se pudo comprobar la cuenta')}>
              <button className="action" onClick={() => setRefresh((n) => n + 1)}>
                {t('Try again', 'Spróbuj ponownie', 'Reintentar')}
              </button>
            </Row>
          ) : !status ? (
            <Row state="now" text={t('Checking sign-in…', 'Sprawdzam logowanie…', 'Comprobando la sesión…')} />
          ) : status.loggedIn ? (
            <AccountRow name={status.email ?? t('email unavailable', 'e-mail niedostępny', 'correo no disponible')} chosen={chosen} use={use} other={login} />
          ) : (
            <Row state={failed?.step === 'login' ? 'failed' : 'wait'} text={t('Sign in to your account', 'Zaloguj się na swoje konto', 'Inicia sesión en tu cuenta')}>
              <button className="action" onClick={login}>
                {t('Sign in', 'Zaloguj', 'Iniciar sesión')}
              </button>
            </Row>
          )}

          {checkAccount && status?.authType && (
            <Row state="done" text={`${t('CLI authorization', 'Autoryzacja CLI', 'Autorización CLI')}: ${status.authType}`} />
          )}
          {checkAccount &&
            (mcp === false ? (
              <Row state="failed" text={t('The Cloudflare MCP does not answer', 'MCP Cloudflare nie odpowiada', 'El MCP de Cloudflare no responde')}>
                <button className="action" onClick={() => setRetryMcp((n) => n + 1)}>
                  {t('Check again', 'Sprawdź ponownie', 'Comprobar de nuevo')}
                </button>
              </Row>
            ) : (
              <Row state={mcp ? 'done' : 'now'} text={mcp ? t('Cloudflare MCP connected', 'Połączono z MCP Cloudflare', 'Conexión con MCP de Cloudflare establecida') : t('Checking the MCP…', 'Sprawdzam MCP…', 'Comprobando el MCP…')} />
            ))}

          {/* bez odpowiedzi nie wiemy, co już jest zrobione, więc nie zgadujemy */}
          {status?.turnstile && checkAccount && mcp !== undefined && (
            <Row state="done" text={t('Turnstile detected in project', 'Wykryto Turnstile w projekcie', 'Turnstile detectado en el proyecto')} />
          )}
          {status && (!status.turnstile || status.config) && checkAccount && mcp !== undefined && <>
          {status.config ? (
            <Row state="done" text={t('Project is configured', 'Projekt skonfigurowany', 'El proyecto está configurado')} />
          ) : (
            <Row state={busy ? 'now' : 'wait'} text={t('The team prepares wrangler.jsonc', 'Zespół przygotuje wrangler.jsonc', 'El equipo prepara wrangler.jsonc')} />
          )}

          {status.connect && (
            <div className="row">
              <label className="step">
                <input type="checkbox" checked={!!auto} disabled={guide !== undefined} onChange={(e) => {
                  const enable = e.currentTarget.checked;
                  setFailed(undefined);
                  setGuide(enable);
                  void invoke('open_url', { url: status.connect }).catch((error) => {
                    setGuide(undefined);
                    setFailed({ step: 'deploy', log: String(error) });
                  });
                }} />
                <span>{t('Deploy after a push to', 'Wdrażaj po pushu na', 'Desplegar tras un push a')} <Mark service="github" />{t('GitHub', 'GitHuba', 'GitHub')}</span>
              </label>
            </div>
          )}
          {guide !== undefined && status.connect && (
            <div className="hint">
              <p>{guide
                ? t('Connect this repository under Settings → Builds.', 'Połącz repozytorium w Settings → Builds.', 'Conecta el repositorio en Settings → Builds.')
                : t('Disconnect the repository under Settings → Builds.', 'Odłącz repozytorium w Settings → Builds.', 'Desconecta el repositorio en Settings → Builds.')}</p>
              <div className="row">
                <button className="action" onClick={() => setGuide(undefined)}>{t('Cancel', 'Anuluj', 'Cancelar')}</button>
                <button className="action" onClick={() => {
                  window.dispatchEvent(new CustomEvent('connected', { detail: { folder, host: 'Cloudflare', enabled: guide } }));
                  setGuide(undefined);
                }}>{t('Confirm change', 'Potwierdź zmianę', 'Confirmar cambio')}</button>
              </div>
            </div>
          )}

          {secrets.length > 0 && doing !== 'deploy' && status?.config && status.loggedIn && (
            <Row state="wait" text={t(`Secrets from .env missing in Cloudflare: ${secrets.join(', ')}`, `Sekrety z .env, których brakuje w Cloudflare: ${secrets.join(', ')}`, `Secretos de .env que faltan en Cloudflare: ${secrets.join(', ')}`)}>
              <button className="action" disabled={busy || sending} onClick={sendSecrets}>
                {t('Send as secrets', 'Wyślij jako sekrety', 'Enviar como secretos')}
              </button>
            </Row>
          )}

          {keys.length > 0 && doing !== 'deploy' && status?.config && (
            <Row state="wait" text={t(`Keys only on your computer (.env): ${keys.join(', ')}`, `Klucze tylko na Twoim komputerze (.env): ${keys.join(', ')}`, `Claves solo en tu equipo (.env): ${keys.join(', ')}`)}>
              {status.loggedIn && (
                <button className="action" disabled={busy} onClick={deploy}>
                  {t('Deploy with keys', 'Wdróż z kluczami', 'Desplegar con claves')}
                </button>
              )}
            </Row>
          )}

          {doing === 'deploy' ? (
            <Row state="now" text={t('Running checks and deploying…', 'Sprawdzam i wdrażam…', 'Ejecutando comprobaciones y desplegando…')} />
          ) : status && status.url !== null && !failed ? (
            <Row state="done" text={t('Deployed', 'Wdrożone', 'Desplegado')}>
              <span className="after">
                {status.url && <Web url={status.url} />}
                {status.loggedIn && status.config && (
                  <button className="action" disabled={busy} onClick={deploy}>
                    {t('Deploy again', 'Wdróż ponownie', 'Desplegar de nuevo')}
                  </button>
                )}
              </span>
            </Row>
          ) : (
            <Row state={failed?.step === 'deploy' ? 'failed' : 'wait'} text={failed?.step === 'deploy' ? t('Deployment failed', 'Wdrożenie nie wyszło', 'El despliegue falló') : busy ? t('Waiting for the team to finish', 'Czekam, aż zespół skończy', 'Esperando a que termine el equipo') : t('Deployment', 'Wdrożenie', 'Despliegue')}>
              {status?.loggedIn && status.config && (
                <button className="action" disabled={busy} onClick={deploy}>
                  {t('Deploy', 'Wdróż', 'Desplegar')}
                </button>
              )}
            </Row>
          )}

          </>}

          {statusError && <pre>{statusError}</pre>}
          {failed && <pre ref={(el) => void (el && (el.scrollTop = el.scrollHeight))}>{failed.log}</pre>}
          {failed?.step === 'deploy' && <NpmFix folder={folder} log={failed.log} retry={deploy} />}
        </IntegrationCard>
      </div>
    </article>
  );
}
