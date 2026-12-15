// Karta Cloudflare w czacie, jak kroki agenta: logowanie, konfiguracja i wdrożenie po Twoim kliknięciu.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CliAccount, useAccount } from './Account.tsx';
import { Avatar, Web } from './Chat.tsx';
import { NpmFix } from './NpmFix.tsx';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';

type Status = { config: boolean; loggedIn: boolean; url: string | null; connect: string | null };
type Deploy = { ok: boolean; url: string | null; log: string };
type State = 'done' | 'now' | 'wait' | 'failed';

export function Row({ state, text, children }: { state: State; text: React.ReactNode; children?: React.ReactNode }) {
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
        <span className={state === 'now' ? 'shimmer' : undefined}>{text}</span>
      </div>
      {children}
    </div>
  );
}

/** `busy`: agenci pracują, więc pliki mogą być w połowie zmiany. */
export function Cloud({ folder, auto, busy, close }: { folder: string; auto?: boolean; busy: boolean; close: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [doing, setDoing] = useState<'' | 'login' | 'deploy'>('');
  const [failed, setFailed] = useState<{ step: 'login' | 'deploy'; log: string }>();
  const [guide, setGuide] = useState(false);
  // czy agenci dostaną narzędzia Cloudflare; `undefined`: jeszcze sprawdzam
  const [mcp, setMcp] = useState<boolean>();
  const card = useRef<HTMLElement>(null);
  const [chosen, use] = useAccount('cloudflare', folder);

  // po pracy agentów mógł pojawić się plik wrangler
  useEffect(() => {
    invoke<Status>('cloud_status', { folder }).then(setStatus);
  }, [folder, busy]);

  // zalogowany Cloudflare włącza agentom jego MCP
  useEffect(() => {
    // agenci dostają MCP dopiero po wyborze konta
    if (!status?.loggedIn || !chosen) return;
    window.dispatchEvent(new CustomEvent('cloud-signed-in', { detail: { folder } }));
    window.dispatchEvent(new Event('project-changed'));
  }, [folder, status?.loggedIn, chosen]);

  const checkMcp = () => {
    setMcp(undefined);
    invoke<boolean>('cloud_mcp', { folder }).then(setMcp, () => setMcp(false));
  };
  useEffect(() => {
    if (status?.loggedIn) checkMcp();
  }, [folder, status?.loggedIn]);

  // karta rośnie sama, więc lista wiadomości o tym nie wie
  useLayoutEffect(() => {
    card.current?.scrollIntoView({ block: 'nearest' });
  }, [status, doing, failed, guide, mcp]);

  const run = (step: 'login' | 'deploy', action: () => Promise<void>) => {
    setDoing(step);
    setFailed(undefined);
    action()
      .catch((error) => setFailed({ step, log: String(error) }))
      .finally(() => setDoing(''));
  };
  const login = () =>
    run('login', async () => {
      await invoke('cloud_login', { folder });
      setStatus(await invoke<Status>('cloud_status', { folder }));
    });
  const deploy = () =>
    run('deploy', async () => {
      const result = await invoke<Deploy>('cloud_deploy', { folder });
      if (!result.ok) return setFailed({ step: 'deploy', log: result.log });
      setStatus((old) => old && { ...old, url: result.url ?? '' });
      window.dispatchEvent(new Event('project-changed'));
      window.dispatchEvent(new CustomEvent('deployed', { detail: { folder } }));
      // chwila na zobaczenie ptaszka; potem stan i link i tak są po prawej
      setTimeout(close, 4000);
    });

  return (
    <article className="message" data-card="cloud" ref={card}>
      <Avatar name="koordo" color="" />
      <div className="body">
        <header>
          <strong>koordo</strong>
        </header>
        <div className="card cloud">
          <div className="title">
            <Mark service="cloudflare" />
            Cloudflare
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>

          {!status ? (
            <Row state="now" text={t('Checking sign-in…', 'Sprawdzam logowanie…', 'Comprobando la sesión…')} />
          ) : status.loggedIn ? (
            <CliAccount service="cloudflare" folder={folder} chosen={chosen} use={use} />
          ) : doing === 'login' ? (
            <Row state="now" text={t('Finish signing in in your browser…', 'Dokończ logowanie w przeglądarce…', 'Termina de iniciar sesión en el navegador…')} />
          ) : (
            <Row state={failed?.step === 'login' ? 'failed' : 'wait'} text={t('Sign in to your account', 'Zaloguj się na swoje konto', 'Inicia sesión en tu cuenta')}>
              <button className="action" onClick={login}>
                {t('Sign in', 'Zaloguj', 'Iniciar sesión')}
              </button>
            </Row>
          )}

          {status?.loggedIn && chosen &&
            (mcp === false ? (
              <Row state="failed" text={t('The Cloudflare MCP does not answer', 'MCP Cloudflare nie odpowiada', 'El MCP de Cloudflare no responde')}>
                <button className="action" onClick={checkMcp}>
                  {t('Check again', 'Sprawdź ponownie', 'Comprobar de nuevo')}
                </button>
              </Row>
            ) : (
              <Row state={mcp ? 'done' : 'now'} text={mcp ? t('Agents have the Cloudflare MCP', 'Agenci mają MCP Cloudflare', 'Los agentes tienen el MCP de Cloudflare') : t('Checking the MCP…', 'Sprawdzam MCP…', 'Comprobando el MCP…')} />
            ))}

          {/* bez odpowiedzi nie wiemy, co już jest zrobione, więc nie zgadujemy */}
          {status && (!status.loggedIn || chosen) && <>
          {status.config ? (
            <Row state="done" text={t('Project is configured', 'Projekt skonfigurowany', 'El proyecto está configurado')} />
          ) : (
            <Row state={busy ? 'now' : 'wait'} text={t('The team prepares wrangler.jsonc', 'Zespół przygotuje wrangler.jsonc', 'El equipo prepara wrangler.jsonc')} />
          )}

          {auto ? (
            <Row state="done" text={<>{t('Deploys by itself after you push to', 'Wdraża się sam po wysłaniu na', 'Se despliega solo cuando haces push a')} <Mark service="github" />{t('GitHub', 'GitHuba', 'GitHub')}</>} />
          ) : (
            status?.connect && (
              <Row state="wait" text={<>{t('Deploy after every push to', 'Wdrażaj po wysłaniu na', 'Desplegar tras cada push a')} <Mark service="github" />{t('GitHub', 'GitHuba', 'GitHub')}</>}>
                <button
                  className="action"
                  onClick={() => {
                    if (guide) return void window.dispatchEvent(new CustomEvent('connected', { detail: { folder } }));
                    setGuide(true);
                    invoke('open_url', { url: status.connect }).catch((error) => setFailed({ step: 'deploy', log: String(error) }));
                  }}
                >
                  {guide ? t('Done', 'Gotowe', 'Hecho') : t('Turn on', 'Włącz', 'Activar')}
                </button>
              </Row>
            )
          )}
          {guide && !auto && (
            <ol className="hint">
              <li>Settings → Builds → Connect</li>
              <li>{t('Pick this repository', 'Wybierz to repozytorium', 'Elige este repositorio')}</li>
              <li>Build command: <code>npm run build</code></li>
            </ol>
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

          {failed && <pre ref={(el) => void (el && (el.scrollTop = el.scrollHeight))}>{failed.log}</pre>}
          {failed?.step === 'deploy' && <NpmFix folder={folder} log={failed.log} retry={deploy} />}
        </div>
      </div>
    </article>
  );
}
