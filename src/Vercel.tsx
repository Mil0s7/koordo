// Karta Vercel w czacie, jak Cloudflare: logowanie, wdrożenie i wdrażanie po pushu po Twoim kliknięciu.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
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

  useEffect(() => {
    invoke<boolean>('vercel_logged_in', { folder }).then(setLoggedIn);
    invoke<string | null>('vercel_site', { folder }).then(setUrl);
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
    <article className="message" ref={card}>
      <Avatar name="koordo" color="" />
      <div className="body">
        <header>
          <strong>koordo</strong>
        </header>
        <div className="card cloud">
          <div className="title">
            <Mark service="vercel" />
            Vercel
            <button title={t('Close', 'Zamknij')} aria-label={t('Close', 'Zamknij')} onClick={close}>
              ✕
            </button>
          </div>

          {loggedIn === undefined ? (
            <Row state="now" text={t('Checking sign-in…', 'Sprawdzam logowanie…')} />
          ) : loggedIn ? (
            <Row state="done" text={t('Signed in', 'Zalogowano')} />
          ) : doing === 'login' ? (
            <Row state="now" text={t('Finish signing in in your browser…', 'Dokończ logowanie w przeglądarce…')} />
          ) : (
            <Row state={failed?.step === 'login' ? 'failed' : 'wait'} text={t('Sign in to your account', 'Zaloguj się na swoje konto')}>
              <button className="action" onClick={login}>
                {t('Sign in', 'Zaloguj')}
              </button>
            </Row>
          )}

          {doing === 'deploy' ? (
            <Row state="now" text={t('Running checks and deploying…', 'Sprawdzam i wdrażam…')} />
          ) : url !== null && failed?.step !== 'deploy' ? (
            <Row state="done" text={t('Deployed', 'Wdrożone')}>
              <span className="after">
                {url && <Web url={url} />}
                {loggedIn && (
                  <button className="action" disabled={busy} onClick={deploy}>
                    {t('Deploy again', 'Wdróż ponownie')}
                  </button>
                )}
              </span>
            </Row>
          ) : (
            <Row state={failed?.step === 'deploy' ? 'failed' : 'wait'} text={failed?.step === 'deploy' ? t('Deployment failed', 'Wdrożenie nie wyszło') : busy ? t('Waiting for the team to finish', 'Czekam, aż zespół skończy') : t('Deployment', 'Wdrożenie')}>
              {loggedIn && (
                <button className="action" disabled={busy} onClick={deploy}>
                  {t('Deploy', 'Wdróż')}
                </button>
              )}
            </Row>
          )}

          {url !== null &&
            (connected ? (
              <Row state="done" text={<>{t('Deploys by itself after you push to', 'Wdraża się sam po wysłaniu na')} <Mark service="github" />{t('GitHub', 'GitHuba')}</>} />
            ) : waiting ? (
              <Row state="now" text={t('Waiting for the GitHub repository…', 'Czekam na repozytorium na GitHubie…')} />
            ) : doing === 'connect' ? (
              <Row state="now" text={t('Connecting the repository…', 'Łączę repozytorium…')} />
            ) : (
              <Row state={failed?.step === 'connect' ? 'failed' : 'wait'} text={<>{t('Deploy after every push to', 'Wdrażaj po wysłaniu na')} <Mark service="github" />{t('GitHub', 'GitHuba')}</>}>
                <button className="action" onClick={turnOn}>
                  {t('Turn on', 'Włącz')}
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
