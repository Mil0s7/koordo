import { rendered } from './diagnostics.ts';
// Karta Netlify w czacie, jak Vercel: logowanie, wdrożenie i wdrażanie po pushu po Twoim kliknięciu.
import { invoke } from './invoke.ts';
import { useEffect, useState } from 'react';
import { CardHeader, IntegrationCard } from './IntegrationCard.tsx';
import { AccountRow, useAccount } from './Account.tsx';
import { Avatar, Web } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { NpmFix } from './NpmFix.tsx';
import { t } from './i18n.ts';
import { HostSecrets } from './HostSecrets.tsx';
import { Mark } from './Mark.tsx';
import { icons, SupabaseStep } from './SupabaseStep.tsx';

type Step = 'login' | 'deploy' | 'connect';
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

export function Netlify({ folder, busy, openGithub, close }: { folder: string; busy: boolean; openGithub: () => void; close: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [loadError, setLoadError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [doing, setDoing] = useState<Step | ''>('');
  const [failed, setFailed] = useState<{ step: Step; log: string }>();
  // puste: jeszcze sprawdzamy
  const [connected, setConnected] = useState<boolean>();
  // projekt bez repozytorium: najpierw karta GitHub, po wysyłce łączymy dalej
  const [waiting, setWaiting] = useState(false);
  // zespół dostał zlecenie na netlify.toml
  const [asked, setAsked] = useState(false);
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

  const deployed = !!loggedIn && chosen && url !== null;
  useEffect(() => {
    if (!deployed) return;
    let active = true;
    const found = (on: boolean) => {
      if (!active) return;
      setConnected(on);
      if (on) window.dispatchEvent(new CustomEvent('connected', { detail: { folder, host: 'Netlify' } }));
    };
    // bez odpowiedzi pokazujemy „Włącz”: ponowne łączenie niczego nie zdubluje
    invoke<boolean>('netlify_auto', { folder }).then(found, () => found(false));
    return () => { active = false; };
  }, [folder, deployed]);

  const setup = failed?.step === 'connect' && failed.log.includes('netlify.toml');
  const askTeam = () => {
    setAsked(true);
    setFailed(undefined);
    window.dispatchEvent(new CustomEvent('netlify-setup', { detail: folder }));
  };

  const run = (step: Step, action: () => Promise<void>) => {
    setDoing(step);
    setAsked(false);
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
  const connect = (build: boolean) =>
    run('connect', async () => {
      setWaiting(false);
      await invoke('netlify_connect', { folder, build });
      setConnected(true);
      window.dispatchEvent(new CustomEvent('connected', { detail: { folder, host: 'Netlify' } }));
    });
  const turnOn = async () => {
    if (await invoke<string | null>('github', { folder })) return connect(false);
    if (await invoke<string | null>('gitlab', { folder })) {
      return setFailed({ step: 'connect', log: t('From here I can connect only GitHub for now. Connect a GitLab project in the Netlify dashboard.', 'Stąd na razie łączę tylko GitHuba. Projekt z GitLaba połącz w panelu Netlify.', 'Por ahora desde aquí solo conecto GitHub. Conecta el proyecto de GitLab en el panel de Netlify.') });
    }
    setWaiting(true);
    openGithub();
  };
  useEffect(() => {
    const pushed = (e: Event) => (e as CustomEvent<{ folder: string }>).detail.folder === folder && waiting && connect(true);
    window.addEventListener('pushed', pushed);
    return () => window.removeEventListener('pushed', pushed);
  });

  return (
    <article className="message" data-card="netlify">
      <Avatar name="koordo" color="" />
      <div className="body">
        <CardHeader />
        <IntegrationCard className="supabase-card">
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

          {deployed && (waiting ? (
            <Row state="now" text={t('Waiting for the GitHub repository…', 'Czekam na repozytorium na GitHubie…', 'Esperando el repositorio de GitHub…')} />
          ) : doing === 'connect' ? (
            <Row state="now" text={t('Connecting the repository…', 'Łączę repozytorium…', 'Conectando el repositorio…')} />
          ) : connected === undefined ? (
            <Row state="now" text={t('Checking the repository…', 'Sprawdzam repozytorium…', 'Comprobando el repositorio…')} />
          ) : (
            <SupabaseStep pending={!connected} icon={failed?.step === 'connect' ? icons.alert : icons.upload} title={t('Deploy after a push', 'Wdrażanie po pushu', 'Desplegar tras un push')}
              detail={connected ? t('On, from GitHub', 'Włączone, z GitHuba', 'Activado, desde GitHub')
                : asked ? t('The team is adding netlify.toml. When it is done, send it to GitHub and turn this on.', 'Zespół dodaje netlify.toml. Gdy skończy, wyślij zmianę na GitHuba i włącz.', 'El equipo añade netlify.toml. Cuando termine, envíalo a GitHub y activa esto.')
                : setup ? t('Needs netlify.toml', 'Potrzebny netlify.toml', 'Falta netlify.toml')
                : failed?.step === 'connect' ? t('Could not connect the repository', 'Nie udało się połączyć repozytorium', 'No se pudo conectar el repositorio') : t('Off', 'Wyłączone', 'Desactivado')}>
              {setup && (
                <button className="action" onClick={askTeam}>
                  {t('Give it to the team', 'Zleć zespołowi', 'Encargar al equipo')}
                </button>
              )}
              {!connected && !setup && (
                <button className="action quiet" disabled={asked && busy} onClick={turnOn}>
                  {failed?.step === 'connect' ? t('Try again', 'Ponów', 'Reintentar') : t('Turn on', 'Włącz', 'Activar')}
                </button>
              )}
            </SupabaseStep>
          ))}

          {loggedIn && chosen && url !== null && doing !== 'deploy' && <HostSecrets host="netlify" title="Netlify" folder={folder} />}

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
