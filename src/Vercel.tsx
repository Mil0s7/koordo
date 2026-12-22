// Karta Vercel w czacie, jak Cloudflare: logowanie, wdrożenie i wdrażanie po pushu po Twoim kliknięciu.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { IntegrationCard } from './IntegrationCard.tsx';
import { AccountRow, useAccount } from './Account.tsx';
import { Avatar, Web } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { NpmFix } from './NpmFix.tsx';
import { McpLogin } from './McpLogin.tsx';
import { HostSecrets } from './HostSecrets.tsx';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';

type Deploy = { ok: boolean; url: string | null; log: string };
type Step = 'login' | 'deploy' | 'connect';
type Status = { account: string | null; loggedIn: boolean; linked: boolean; url: string | null };

async function readStatus(folder: string): Promise<Status> {
  const [account, project, url] = await Promise.all([
    invoke<string | null>('account_name', { folder, service: 'vercel' }),
    invoke<string | null>('vercel', { folder }),
    invoke<string | null>('vercel_site', { folder }),
  ]);
  const loggedIn = !!account || await invoke<boolean>('vercel_logged_in', { folder });
  return { account, loggedIn, linked: !!project || url !== null, url };
}

export function Vercel({ folder, busy, openGithub, close }: { folder: string; busy: boolean; openGithub: () => void; close: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [loadError, setLoadError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const loggedIn = status?.loggedIn;
  const url = status?.url ?? null;
  const [doing, setDoing] = useState<Step | ''>('');
  const [failed, setFailed] = useState<{ step: Step; log: string }>();
  const [connected, setConnected] = useState(false);
  // projekt bez repozytorium: najpierw karta GitHub, po wysyłce łączymy dalej
  const [waiting, setWaiting] = useState(false);
  const [accountSelected, use] = useAccount('vercel', folder);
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


  const run = (step: Step, action: () => Promise<void>) => {
    setDoing(step);
    setFailed(undefined);
    action()
      .catch((error) => setFailed({ step, log: String(error) }))
      .finally(() => setDoing(''));
  };
  const login = () =>
    run('login', async () => {
      setStatus(undefined);
      setWaiting(false);
      try {
        await invoke('vercel_login', { folder });
        use();
      } finally {
        setRefresh((n) => n + 1);
      }
    });
  const deploy = () =>
    run('deploy', async () => {
      const result = await invoke<Deploy>('vercel_deploy', { folder });
      if (!result.ok) return setFailed({ step: 'deploy', log: result.log });
      setStatus((old) => old && { ...old, linked: true, url: result.url ?? '' });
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
    if (await invoke<string | null>('gitlab', { folder })) {
      return setFailed({ step: 'connect', log: t('From here I can connect only GitHub for now. Connect a GitLab project in the Vercel dashboard.', 'Stąd na razie łączę tylko GitHuba. Projekt z GitLaba połącz w panelu Vercela.', 'Por ahora desde aquí solo conecto GitHub. Conecta el proyecto de GitLab en el panel de Vercel.') });
    }
    setWaiting(true);
    openGithub();
  };
  useEffect(() => {
    const pushed = (e: Event) => (e as CustomEvent<{ folder: string }>).detail.folder === folder && waiting && connect();
    window.addEventListener('pushed', pushed);
    return () => window.removeEventListener('pushed', pushed);
  });

  return (
    <article className="message" data-card="vercel">
      <Avatar name="koordo" color="" />
      <div className="body">
        <header>
          <strong>koordo</strong>
        </header>
        <IntegrationCard>
          <div className="title">
            <Mark service="vercel" />
            Vercel
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>

          {doing === 'login' ? (
            <Row state="now" text={t('Finish signing in in your browser…', 'Dokończ logowanie w przeglądarce…', 'Termina de iniciar sesión en el navegador…')} />
          ) : loadError ? (
            <Row state="failed" text={t('Could not load Vercel', 'Nie udało się wczytać Vercela', 'No se pudo cargar Vercel')}>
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

          {loggedIn && url !== null && chosen &&
            (connected ? (
              <Row state="done" text={<>{t('Deploys by itself after you push to', 'Wdraża się sam po wysłaniu na', 'Se despliega solo cuando haces push a')} <Mark service="github" />{t('GitHub', 'GitHuba', 'GitHub')}</>} />
            ) : waiting ? (
              <Row state="now" text={t('Waiting for the GitHub repository…', 'Czekam na repozytorium na GitHubie…', 'Esperando el repositorio de GitHub…')} />
            ) : doing === 'connect' ? (
              <Row state="now" text={t('Connecting the repository…', 'Łączę repozytorium…', 'Conectando el repositorio…')} />
            ) : (
              <Row state={failed?.step === 'connect' ? 'failed' : 'wait'} text={<>{t('Deploy after every push to', 'Wdrażaj po wysłaniu na', 'Desplegar tras cada push a')} <Mark service="github" />{t('GitHub', 'GitHuba', 'GitHub')}</>}>
                <button className="action" onClick={turnOn}>
                  {failed?.step === 'connect' ? t('Try again', 'Spróbuj ponownie', 'Reintentar') : t('Turn on', 'Włącz', 'Activar')}
                </button>
              </Row>
            ))}
          {loggedIn && chosen && url !== null && doing !== 'deploy' && <HostSecrets host="vercel" title="Vercel" folder={folder} />}
          {loggedIn && chosen && <McpLogin service="vercel" folder={folder} />}
          {/* najczęstsza przyczyna: aplikacja Vercela na GitHubie nie widzi tego (zwykle prywatnego) repozytorium */}
          {failed?.step === 'connect' && (
            <Row state="wait" text={t('Let Vercel see your GitHub repositories, then try again', 'Daj Vercelowi dostęp do repozytoriów na GitHubie i spróbuj ponownie', 'Da a Vercel acceso a tus repositorios de GitHub y vuelve a intentarlo')}>
              <button className="action" onClick={() => invoke('open_url', { url: 'https://github.com/apps/vercel/installations/new' })}>
                {t('Give access', 'Daj dostęp', 'Dar acceso')}
              </button>
            </Row>
          )}

          {loadError && <pre>{loadError}</pre>}
          {failed && <pre ref={(el) => void (el && (el.scrollTop = el.scrollHeight))}>{failed.log}</pre>}
          {failed?.step === 'deploy' && <NpmFix folder={folder} log={failed.log} retry={deploy} />}
        </IntegrationCard>
      </div>
    </article>
  );
}
