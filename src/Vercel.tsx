import { rendered } from './diagnostics.ts';
// Karta Vercel w czacie, jak Cloudflare: logowanie, wdrożenie i wdrażanie po pushu po Twoim kliknięciu.
import { invoke } from './invoke.ts';
import { useEffect, useState } from 'react';
import { CardHeader, IntegrationCard } from './IntegrationCard.tsx';
import { AccountRow, SignInWait, useAccount } from './Account.tsx';
import { Avatar, Web } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { NpmFix } from './NpmFix.tsx';
import { McpLogin } from './McpLogin.tsx';
import { HostSecrets } from './HostSecrets.tsx';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';
import { icons, SupabaseStep } from './SupabaseStep.tsx';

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
  const noGithub = failed?.step === 'connect' && /login\s+connection/i.test(failed.log);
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
        <CardHeader />
        <IntegrationCard className="supabase-card">
          <div className="title">
            <Mark service="vercel" />
            Vercel
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>

          {doing === 'login' ? (
            <SignInWait service="vercel" />
          ) : loadError ? (
            <SupabaseStep pending icon={icons.alert} title={t('Account', 'Konto', 'Cuenta')} detail={t('Could not check the account', 'Nie udało się sprawdzić konta', 'No se pudo comprobar la cuenta')}>
              <button className="action" onClick={() => setRefresh((n) => n + 1)}>
                {t('Try again', 'Ponów', 'Reintentar')}
              </button>
            </SupabaseStep>
          ) : !status ? (
            <Row state="now" text={t('Checking sign-in…', 'Sprawdzam logowanie…', 'Comprobando la sesión…')} />
          ) : loggedIn ? (
            <AccountRow name={status.account} chosen={chosen} use={use} other={login} />
          ) : (
            <SupabaseStep pending icon={failed?.step === 'login' ? icons.alert : icons.person} title={t('Account', 'Konto', 'Cuenta')}
              detail={failed?.step === 'login' ? t('Sign-in failed', 'Logowanie nie wyszło', 'No se pudo iniciar sesión') : t('Not signed in', 'Nie zalogowano', 'Sin iniciar sesión')}>
              <button className="action" onClick={login}>
                {t('Sign in', 'Zaloguj', 'Iniciar sesión')}
              </button>
            </SupabaseStep>
          )}

          {loggedIn && chosen && <McpLogin service="vercel" folder={folder} />}

          {loggedIn && url !== null && chosen &&
            (waiting && !connected ? (
              <Row state="now" text={t('Waiting for the GitHub repository…', 'Czekam na repozytorium na GitHubie…', 'Esperando el repositorio de GitHub…')} />
            ) : doing === 'connect' ? (
              <Row state="now" text={t('Connecting the repository…', 'Łączę repozytorium…', 'Conectando el repositorio…')} />
            ) : (
              <SupabaseStep pending={!connected} icon={failed?.step === 'connect' ? icons.alert : icons.upload} title={t('Deploy after a push', 'Wdrażanie po pushu', 'Desplegar tras un push')}
                detail={connected ? t('On, from GitHub', 'Włączone, z GitHuba', 'Activado, desde GitHub')
                  : failed?.step === 'connect' ? t('Could not connect the repository', 'Nie udało się połączyć repozytorium', 'No se pudo conectar el repositorio') : t('Off', 'Wyłączone', 'Desactivado')}>
                {!connected && (
                  <button className="action quiet" onClick={turnOn}>
                    {failed?.step === 'connect' ? t('Try again', 'Ponów', 'Reintentar') : t('Turn on', 'Włącz', 'Activar')}
                  </button>
                )}
              </SupabaseStep>
            ))}
          {/* konto Vercel założone przez Google albo e-mail nie ma GitHuba wśród metod logowania; bez tego dostęp do repozytoriów nic nie da */}
          {noGithub && (
            <SupabaseStep pending icon={icons.key} title={t('GitHub on your Vercel account', 'GitHub na koncie Vercel', 'GitHub en tu cuenta de Vercel')} detail={t('Add GitHub on the Vercel page that opens, then try again', 'Dodaj GitHuba na stronie Vercela, która się otworzy, i spróbuj ponownie', 'Añade GitHub en la página de Vercel que se abre y vuelve a intentarlo')}>
              <button className="action" onClick={() => invoke('open_url', { url: 'https://vercel.com/account/settings/authentication' })}>
                {t('Add GitHub', 'Dodaj GitHuba', 'Añadir GitHub')}
              </button>
            </SupabaseStep>
          )}
          {/* najczęstsza przyczyna: aplikacja Vercela na GitHubie nie widzi tego (zwykle prywatnego) repozytorium */}
          {failed?.step === 'connect' && !noGithub && (
            <SupabaseStep pending icon={icons.key} title={t('Access to GitHub', 'Dostęp do GitHuba', 'Acceso a GitHub')} detail={t('Let Vercel see your repositories, then try again', 'Daj Vercelowi dostęp do repozytoriów i spróbuj ponownie', 'Da a Vercel acceso a tus repositorios y vuelve a intentarlo')}>
              <button className="action" onClick={() => invoke('open_url', { url: 'https://github.com/apps/vercel/installations/new' })}>
                {t('Give access', 'Daj dostęp', 'Dar acceso')}
              </button>
            </SupabaseStep>
          )}

          {loggedIn && chosen && url !== null && doing !== 'deploy' && <HostSecrets host="vercel" title="Vercel" folder={folder} />}

          {loggedIn && chosen && (doing === 'deploy' ? (
            <Row state="now" text={t('Running checks and deploying…', 'Sprawdzam i wdrażam…', 'Ejecutando comprobaciones y desplegando…')} />
          ) : (
            <SupabaseStep pending={url === null || failed?.step === 'deploy'} icon={failed?.step === 'deploy' ? icons.alert : icons.upload} title={t('Site', 'Strona', 'Sitio')}
              detail={failed?.step === 'deploy' ? t('Deployment failed', 'Wdrożenie nie wyszło', 'El despliegue falló')
                : busy ? t('Waiting for the team to finish', 'Czekam, aż zespół skończy', 'Esperando a que termine el equipo')
                : url ? new URL(url).host
                : url === '' ? t('Deployed', 'Wdrożona', 'Desplegado') : t('Not deployed yet', 'Jeszcze nie wdrożona', 'Aún sin desplegar')}>
              {url && <Web url={url} />}
              <button className="action" disabled={busy} onClick={deploy}>
                {t('Deploy', 'Wdróż', 'Desplegar')}
              </button>
            </SupabaseStep>
          ))}

          {loadError && <pre ref={el => rendered(el)}>{loadError}</pre>}
          {failed && <pre ref={(el) => { rendered(el); if (el) el.scrollTop = el.scrollHeight; }}>{failed.log}</pre>}
          {failed?.step === 'deploy' && <NpmFix folder={folder} log={failed.log} retry={deploy} />}
        </IntegrationCard>
      </div>
    </article>
  );
}
