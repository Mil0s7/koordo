import { rendered } from './diagnostics.ts';
// Karta Railway w czacie, jak Vercel: logowanie i wdrożenie po Twoim kliknięciu. Wymaga zainstalowanego CLI Railway.
import { invoke } from './invoke.ts';
import { useEffect, useState } from 'react';
import { CardHeader, IntegrationCard } from './IntegrationCard.tsx';
import { CliAccount, useAccount } from './Account.tsx';
import { Avatar, Web } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { NpmFix } from './NpmFix.tsx';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';
import { icons, SupabaseStep } from './SupabaseStep.tsx';

type Status = { installed: boolean; loggedIn: boolean };
type Deploy = { ok: boolean; url: string | null; log: string };
type Step = 'login' | 'deploy' | 'install';

export function Railway({ folder, busy, close }: { folder: string; busy: boolean; close: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [url, setUrl] = useState<string | null>(null);
  const [doing, setDoing] = useState<Step | ''>('');
  const [failed, setFailed] = useState<{ step: Step; log: string }>();
  const [chosen, use] = useAccount('railway', folder);

  useEffect(() => {
    // oba naraz, żeby karta nie przeskakiwała; pusty napis: projekt ma konfigurację, ale jeszcze nie był wdrożony
    Promise.all([invoke<Status>('railway_status', { folder }), invoke<string | null>('railway', { folder })]).then(([found, site]) => (setStatus(found), setUrl(site || null)));
  }, [folder]);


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
    <article className="message" data-card="railway">
      <Avatar name="koordo" color="" />
      <div className="body">
        <CardHeader />
        <IntegrationCard className="supabase-card">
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
              <SupabaseStep pending icon={failed?.step === 'install' ? icons.alert : icons.download} title="Railway CLI" detail={doing === 'install' ? t('Installing the Railway CLI…', 'Instaluję CLI Railway…', 'Instalando Railway CLI…') : failed?.step === 'install' ? t('Installation failed', 'Instalacja nie wyszła', 'La instalación falló') : t('Not installed', 'Nie zainstalowano', 'No instalado')}>
                <button className={doing === 'install' ? 'action spinning' : 'action'} aria-busy={doing === 'install'} disabled={doing === 'install'} onClick={install}>
                  {t('Install', 'Zainstaluj', 'Instalar')}
                </button>
              </SupabaseStep>
          ) : status.loggedIn ? (
            <CliAccount service="railway" folder={folder} chosen={chosen} use={use} changed={() => void invoke<Status>('railway_status', { folder }).then(setStatus)} />
          ) : doing === 'login' ? (
            <Row state="now" text={t('Finish signing in in your browser…', 'Dokończ logowanie w przeglądarce…', 'Termina de iniciar sesión en el navegador…')} />
          ) : (
            <SupabaseStep pending icon={failed?.step === 'login' ? icons.alert : icons.person} title={t('Account', 'Konto', 'Cuenta')}
              detail={failed?.step === 'login' ? t('Sign-in failed', 'Logowanie nie wyszło', 'No se pudo iniciar sesión') : t('Not signed in', 'Nie zalogowano', 'Sin iniciar sesión')}>
              <button className="action" onClick={login}>
                {t('Sign in', 'Zaloguj', 'Iniciar sesión')}
              </button>
            </SupabaseStep>
          )}

          {status?.loggedIn && chosen && (doing === 'deploy' ? (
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

          {failed && <pre ref={(el) => { rendered(el); if (el) el.scrollTop = el.scrollHeight; }}>{failed.log}</pre>}
          {failed?.step === 'deploy' && <NpmFix folder={folder} log={failed.log} retry={deploy} />}
        </IntegrationCard>
      </div>
    </article>
  );
}
