// Karta Netlify w czacie, jak Vercel: logowanie i wdrożenie po Twoim kliknięciu.
// ponytail: bez wdrażania po pushu (CLI pyta o repozytorium interaktywnie); dodać, gdy ktoś poprosi
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { IntegrationCard } from './IntegrationCard.tsx';
import { AccountRow, useAccount } from './Account.tsx';
import { Avatar, Web } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { NpmFix } from './NpmFix.tsx';
import { t } from './i18n.ts';
import { HostSecrets } from './HostSecrets.tsx';
import { Mark } from './Mark.tsx';

type Deploy = { ok: boolean; url: string | null; log: string };
type Status = { account: string | null; loggedIn: boolean; linked: boolean; url: string | null };

async function readStatus(folder: string): Promise<Status> {
  const [login, project] = await Promise.all([
    invoke<{ loggedIn: boolean; account: string | null }>('netlify_status', { folder }),
    // adres, gdy program już wdrażał; pusty tekst: projekt skonfigurowany, ale jeszcze niewdrożony
    invoke<string | null>('netlify', { folder }),
  ]);
  return { account: login.account, loggedIn: login.loggedIn, linked: project !== null, url: project || null };
}

export function Netlify({ folder, busy, close }: { folder: string; busy: boolean; close: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [loadError, setLoadError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [doing, setDoing] = useState<'login' | 'deploy' | ''>('');
  const [failed, setFailed] = useState<{ step: 'login' | 'deploy'; log: string }>();
  const [accountSelected, use] = useAccount('netlify', folder);
  const loggedIn = status?.loggedIn;
  const url = status?.url ?? null;
  const chosen = accountSelected || !!status?.linked;

  useEffect(() => {
    let active = true;
    setLoadError('');
    readStatus(folder).then(
      (next) => { if (active) setStatus(next); },
      (error) => { if (active) setLoadError(String(error)); },
    );
    return () => { active = false; };
  }, [folder, refresh]);

  const run = (step: 'login' | 'deploy', action: () => Promise<void>) => {
    setDoing(step);
    setFailed(undefined);
    action()
      .catch((error) => setFailed({ step, log: String(error) }))
      .finally(() => setDoing(''));
  };
  const login = () =>
    run('login', async () => {
      setStatus(undefined);
      try {
        // przy zalogowanym koncie CLI nie zaloguje nowego, więc „inne konto” wylogowuje najpierw
        await invoke(status?.loggedIn ? 'account_switch' : 'netlify_login', status?.loggedIn ? { folder, service: 'netlify' } : { folder });
        use();
      } finally {
        setRefresh((n) => n + 1);
      }
    });
  const deploy = () =>
    run('deploy', async () => {
      const result = await invoke<Deploy>('netlify_deploy', { folder });
      if (!result.ok) return setFailed({ step: 'deploy', log: result.log });
      setStatus((old) => old && { ...old, linked: true, url: result.url ?? '' });
      window.dispatchEvent(new Event('project-changed'));
    });

  return (
    <article className="message" data-card="netlify">
      <Avatar name="koordo" color="" />
      <div className="body">
        <header>
          <strong>koordo</strong>
        </header>
        <IntegrationCard>
          <div className="title">
            <Mark service="netlify" />
            Netlify
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>

          {doing === 'login' ? (
            <Row state="now" text={t('Finish signing in in your browser…', 'Dokończ logowanie w przeglądarce…', 'Termina de iniciar sesión en el navegador…')} />
          ) : loadError ? (
            <Row state="failed" text={t('Could not load Netlify', 'Nie udało się wczytać Netlify', 'No se pudo cargar Netlify')}>
              <button className="action" onClick={() => setRefresh((n) => n + 1)}>{t('Try again', 'Spróbuj ponownie', 'Reintentar')}</button>
            </Row>
          ) : !status ? (
            <Row state="now" text={t('Checking sign-in…', 'Sprawdzam logowanie…', 'Comprobando la sesión…')} />
          ) : loggedIn ? (
            <AccountRow name={status.account} chosen={chosen} use={use} other={login} />
          ) : (
            <Row state={failed?.step === 'login' ? 'failed' : 'wait'} text={t('Sign in to your account', 'Zaloguj się na swoje konto', 'Inicia sesión en tu cuenta')}>
              <button className="action" onClick={login}>
                {t('Sign in', 'Zaloguj', 'Iniciar sesión')}
              </button>
            </Row>
          )}

          {loggedIn && chosen && (doing === 'deploy' ? (
            <Row state="now" text={t('Running checks and deploying…', 'Sprawdzam i wdrażam…', 'Ejecutando comprobaciones y desplegando…')} />
          ) : url !== null && failed?.step !== 'deploy' ? (
            <Row state="done" text={t('Deployed', 'Wdrożone', 'Desplegado')}>
              <span className="after">
                {url && <Web url={url} />}
                <button className="action" disabled={busy} onClick={deploy}>
                  {t('Deploy again', 'Wdróż ponownie', 'Desplegar de nuevo')}
                </button>
              </span>
            </Row>
          ) : (
            <Row state={failed?.step === 'deploy' ? 'failed' : 'wait'} text={failed?.step === 'deploy' ? t('Deployment failed', 'Wdrożenie nie wyszło', 'El despliegue falló') : busy ? t('Waiting for the team to finish', 'Czekam, aż zespół skończy', 'Esperando a que termine el equipo') : t('Deployment', 'Wdrożenie', 'Despliegue')}>
              <button className="action" disabled={busy} onClick={deploy}>
                {t('Deploy', 'Wdróż', 'Desplegar')}
              </button>
            </Row>
          ))}

          {loggedIn && chosen && url !== null && doing !== 'deploy' && <HostSecrets host="netlify" title="Netlify" folder={folder} />}
          {loadError && <pre>{loadError}</pre>}
          {failed && <pre ref={(el) => void (el && (el.scrollTop = el.scrollHeight))}>{failed.log}</pre>}
          {failed?.step === 'deploy' && <NpmFix folder={folder} log={failed.log} retry={deploy} />}
        </IntegrationCard>
      </div>
    </article>
  );
}
