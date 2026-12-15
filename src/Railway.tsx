// Karta Railway w czacie, jak Vercel: logowanie i wdrożenie po Twoim kliknięciu. Wymaga zainstalowanego CLI Railway.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CliAccount, useAccount } from './Account.tsx';
import { Avatar, Web } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { NpmFix } from './NpmFix.tsx';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';

type Status = { installed: boolean; loggedIn: boolean };
type Deploy = { ok: boolean; url: string | null; log: string };
type Step = 'login' | 'deploy' | 'install';

export function Railway({ folder, busy, close }: { folder: string; busy: boolean; close: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [url, setUrl] = useState<string | null>(null);
  const [doing, setDoing] = useState<Step | ''>('');
  const [failed, setFailed] = useState<{ step: Step; log: string }>();
  const card = useRef<HTMLElement>(null);
  const [chosen, use] = useAccount('railway', folder);

  useEffect(() => {
    // oba naraz, żeby karta nie przeskakiwała; pusty napis: projekt ma konfigurację, ale jeszcze nie był wdrożony
    Promise.all([invoke<Status>('railway_status', { folder }), invoke<string | null>('railway', { folder })]).then(([found, site]) => (setStatus(found), setUrl(site || null)));
  }, [folder]);

  useLayoutEffect(() => {
    card.current?.scrollIntoView({ block: 'nearest' });
  }, [status, url, doing, failed]);

  const run = (step: Step, action: () => Promise<void>) => {
    setDoing(step);
    setFailed(undefined);
    action()
      .catch((error) => setFailed({ step, log: String(error) }))
      .finally(() => setDoing(''));
  };
  const install = () =>
    run('install', async () => {
      await invoke('railway_install');
      setStatus(await invoke<Status>('railway_status', { folder }));
    });
  const login = () =>
    run('login', async () => {
      await invoke('railway_login', { folder });
      setStatus(await invoke<Status>('railway_status', { folder }));
    });
  const deploy = () =>
    run('deploy', async () => {
      const result = await invoke<Deploy>('railway_deploy', { folder });
      if (!result.ok) return setFailed({ step: 'deploy', log: result.log });
      setUrl(result.url ?? '');
      window.dispatchEvent(new Event('project-changed'));
    });

  return (
    <article className="message" data-card="railway" ref={card}>
      <Avatar name="koordo" color="" />
      <div className="body">
        <header>
          <strong>koordo</strong>
        </header>
        <div className="card cloud">
          <div className="title">
            <Mark service="railway" />
            Railway
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>

          {!status ? (
            <Row state="now" text={t('Checking sign-in…', 'Sprawdzam logowanie…', 'Comprobando la sesión…')} />
          ) : !status.installed ? (
            doing === 'install' ? (
              <Row state="now" text={t('Installing the Railway CLI…', 'Instaluję CLI Railway…', 'Instalando Railway CLI…')} />
            ) : (
              <Row state="failed" text={t('Railway CLI is not installed', 'Nie ma zainstalowanego CLI Railway', 'Railway CLI no está instalado')}>
                <button className="action" onClick={install}>
                  {t('Install', 'Zainstaluj', 'Instalar')}
                </button>
              </Row>
            )
          ) : status.loggedIn ? (
            <CliAccount service="railway" folder={folder} chosen={chosen} use={use} changed={() => void invoke<Status>('railway_status', { folder }).then(setStatus)} />
          ) : doing === 'login' ? (
            <Row state="now" text={t('Finish signing in in your browser…', 'Dokończ logowanie w przeglądarce…', 'Termina de iniciar sesión en el navegador…')} />
          ) : (
            <Row state={failed?.step === 'login' ? 'failed' : 'wait'} text={t('Sign in to your account', 'Zaloguj się na swoje konto', 'Inicia sesión en tu cuenta')}>
              <button className="action" onClick={login}>
                {t('Sign in', 'Zaloguj', 'Iniciar sesión')}
              </button>
            </Row>
          )}

          {status && (!status.loggedIn || chosen) && (doing === 'deploy' ? (
            <Row state="now" text={t('Running checks and deploying…', 'Sprawdzam i wdrażam…', 'Ejecutando comprobaciones y desplegando…')} />
          ) : url !== null && failed?.step !== 'deploy' ? (
            <Row state="done" text={t('Deployed', 'Wdrożone', 'Desplegado')}>
              <span className="after">
                {url && <Web url={url} />}
                {status?.loggedIn && (
                  <button className="action" disabled={busy} onClick={deploy}>
                    {t('Deploy again', 'Wdróż ponownie', 'Desplegar de nuevo')}
                  </button>
                )}
              </span>
            </Row>
          ) : (
            <Row state={failed?.step === 'deploy' ? 'failed' : 'wait'} text={failed?.step === 'deploy' ? t('Deployment failed', 'Wdrożenie nie wyszło', 'El despliegue falló') : busy ? t('Waiting for the team to finish', 'Czekam, aż zespół skończy', 'Esperando a que termine el equipo') : t('Deployment', 'Wdrożenie', 'Despliegue')}>
              {status?.loggedIn && (
                <button className="action" disabled={busy} onClick={deploy}>
                  {t('Deploy', 'Wdróż', 'Desplegar')}
                </button>
              )}
            </Row>
          ))}

          {failed && <pre ref={(el) => void (el && (el.scrollTop = el.scrollHeight))}>{failed.log}</pre>}
          {failed?.step === 'deploy' && <NpmFix folder={folder} log={failed.log} retry={deploy} />}
        </div>
      </div>
    </article>
  );
}
