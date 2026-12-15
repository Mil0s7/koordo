// Karta Vercel w czacie, jak Cloudflare: logowanie, wdrożenie i wdrażanie po pushu po Twoim kliknięciu.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CliAccount, useAccount } from './Account.tsx';
import { Avatar, Web } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { NpmFix } from './NpmFix.tsx';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';

type Deploy = { ok: boolean; url: string | null; log: string };
type Step = 'login' | 'deploy' | 'connect';

export function Vercel({ folder, busy, openGithub, close }: { folder: string; busy: boolean; openGithub: () => void; close: () => void }) {
  const [loggedIn, setLoggedIn] = useState<boolean>();
  const [url, setUrl] = useState<string | null>(null);
  const [doing, setDoing] = useState<Step | ''>('');
  const [failed, setFailed] = useState<{ step: Step; log: string }>();
  const [connected, setConnected] = useState(false);
  // projekt bez repozytorium: najpierw karta GitHub, po wysyłce łączymy dalej
  const [waiting, setWaiting] = useState(false);
  const card = useRef<HTMLElement>(null);
  const [chosen, use] = useAccount('vercel', folder);

  useEffect(() => {
    // oba naraz, żeby karta nie przeskakiwała
    Promise.all([invoke<boolean>('vercel_logged_in', { folder }), invoke<string | null>('vercel_site', { folder })]).then(([found, site]) => (setLoggedIn(found), setUrl(site)));
  }, [folder]);

  useLayoutEffect(() => {
    card.current?.scrollIntoView({ block: 'nearest' });
  }, [loggedIn, url, doing, failed, connected]);

  const run = (step: Step, action: () => Promise<void>) => {
    setDoing(step);
    setFailed(undefined);
    action()
      .catch((error) => setFailed({ step, log: String(error) }))
      .finally(() => setDoing(''));
  };
  const login = () =>
    run('login', async () => {
      await invoke('vercel_login', { folder });
      setLoggedIn(await invoke<boolean>('vercel_logged_in', { folder }));
    });
  const deploy = () =>
    run('deploy', async () => {
      const result = await invoke<Deploy>('vercel_deploy', { folder });
      if (!result.ok) return setFailed({ step: 'deploy', log: result.log });
      setUrl(result.url ?? '');
      window.dispatchEvent(new Event('project-changed'));
    });
  const connect = () =>
    run('connect', async () => {
      setWaiting(false);
      await invoke('vercel_connect', { folder });
      setConnected(true);
      window.dispatchEvent(new CustomEvent('connected', { detail: { folder, host: 'Vercel' } }));
    });
  const turnOn = async () => {
    if (await invoke<string | null>('github', { folder })) return connect();
    setWaiting(true);
    openGithub();
  };
  useEffect(() => {
    const pushed = (e: Event) => (e as CustomEvent<{ folder: string }>).detail.folder === folder && waiting && connect();
    window.addEventListener('pushed', pushed);
    return () => window.removeEventListener('pushed', pushed);
  });

  return (
    <article className="message" data-card="vercel" ref={card}>
      <Avatar name="koordo" color="" />
      <div className="body">
        <header>
          <strong>koordo</strong>
        </header>
        <div className="card cloud">
          <div className="title">
            <Mark service="vercel" />
            Vercel
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>

          {loggedIn === undefined ? (
            <Row state="now" text={t('Checking sign-in…', 'Sprawdzam logowanie…', 'Comprobando la sesión…')} />
          ) : loggedIn ? (
            <CliAccount service="vercel" folder={folder} chosen={chosen} use={use} />
          ) : doing === 'login' ? (
            <Row state="now" text={t('Finish signing in in your browser…', 'Dokończ logowanie w przeglądarce…', 'Termina de iniciar sesión en el navegador…')} />
          ) : (
            <Row state={failed?.step === 'login' ? 'failed' : 'wait'} text={t('Sign in to your account', 'Zaloguj się na swoje konto', 'Inicia sesión en tu cuenta')}>
              <button className="action" onClick={login}>
                {t('Sign in', 'Zaloguj', 'Iniciar sesión')}
              </button>
            </Row>
          )}

          {loggedIn !== undefined && (!loggedIn || chosen) && (doing === 'deploy' ? (
            <Row state="now" text={t('Running checks and deploying…', 'Sprawdzam i wdrażam…', 'Ejecutando comprobaciones y desplegando…')} />
          ) : url !== null && failed?.step !== 'deploy' ? (
            <Row state="done" text={t('Deployed', 'Wdrożone', 'Desplegado')}>
              <span className="after">
                {url && <Web url={url} />}
                {loggedIn && (
                  <button className="action" disabled={busy} onClick={deploy}>
                    {t('Deploy again', 'Wdróż ponownie', 'Desplegar de nuevo')}
                  </button>
                )}
              </span>
            </Row>
          ) : (
            <Row state={failed?.step === 'deploy' ? 'failed' : 'wait'} text={failed?.step === 'deploy' ? t('Deployment failed', 'Wdrożenie nie wyszło', 'El despliegue falló') : busy ? t('Waiting for the team to finish', 'Czekam, aż zespół skończy', 'Esperando a que termine el equipo') : t('Deployment', 'Wdrożenie', 'Despliegue')}>
              {loggedIn && (
                <button className="action" disabled={busy} onClick={deploy}>
                  {t('Deploy', 'Wdróż', 'Desplegar')}
                </button>
              )}
            </Row>
          ))}

          {url !== null && chosen &&
            (connected ? (
              <Row state="done" text={<>{t('Deploys by itself after you push to', 'Wdraża się sam po wysłaniu na', 'Se despliega solo cuando haces push a')} <Mark service="github" />{t('GitHub', 'GitHuba', 'GitHub')}</>} />
            ) : waiting ? (
              <Row state="now" text={t('Waiting for the GitHub repository…', 'Czekam na repozytorium na GitHubie…', 'Esperando el repositorio de GitHub…')} />
            ) : doing === 'connect' ? (
              <Row state="now" text={t('Connecting the repository…', 'Łączę repozytorium…', 'Conectando el repositorio…')} />
            ) : (
              <Row state={failed?.step === 'connect' ? 'failed' : 'wait'} text={<>{t('Deploy after every push to', 'Wdrażaj po wysłaniu na', 'Desplegar tras cada push a')} <Mark service="github" />{t('GitHub', 'GitHuba', 'GitHub')}</>}>
                <button className="action" onClick={turnOn}>
                  {t('Turn on', 'Włącz', 'Activar')}
                </button>
              </Row>
            ))}

          {failed && <pre ref={(el) => void (el && (el.scrollTop = el.scrollHeight))}>{failed.log}</pre>}
          {failed?.step === 'deploy' && <NpmFix folder={folder} log={failed.log} retry={deploy} />}
        </div>
      </div>
    </article>
  );
}
