// Karta GitHub albo GitLab w czacie: konto, repozytorium, lista plików i wysyłka po Twoim kliknięciu.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { CardHeader, IntegrationCard } from './IntegrationCard.tsx';
import { useAccount } from './Account.tsx';
import { Avatar, Web } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { t } from './i18n.ts';
import { Get, missingPrograms } from './Install.tsx';
import { Mark } from './Mark.tsx';
import { Menu, type MenuState } from './Menu.tsx';
import { McpLogin } from './McpLogin.tsx';
import { commitMessage, type Commit, type Host } from './state.ts';
import { icons, SupabaseStep } from './SupabaseStep.tsx';

type Status = {
  cli: boolean;
  account: string | null;
  repo: string | null;
  files: string[];
  skipped: number;
  blocked: string[];
  unpushed: number;
  ownEmail: boolean;
  name: string;
  host: Host | '';
};

export type Site = 'github' | 'gitlab';
/** Strona z kodem logowania i program, którym wysyłamy. */
const SITES = {
  github: { title: 'GitHub', device: 'https://github.com/login/device', program: 'gh', cli: 'GitHub CLI' },
  gitlab: { title: 'GitLab', device: 'https://gitlab.com/oauth/device', program: 'glab', cli: 'GitLab CLI' },
} as const;

/** `busy`: agenci pracują, więc pliki mogą być w połowie zmiany. */
export function GitHub({ site, folder, commits, auto, busy, close }: { site: Site; folder: string; commits?: Commit[]; auto?: Host; busy: boolean; close: () => void }) {
  const { title, device, program, cli } = SITES[site];
  const [status, setStatus] = useState<Status>();
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState('');
  const [failed, setFailed] = useState('');
  const [unread, setUnread] = useState('');
  const [noGit, setNoGit] = useState(false);
  const [name, setName] = useState<string>();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState<string>();
  const [deploy, setDeploy] = useState(true);
  const [held, setHeld] = useState(false);
  const [menu, setMenu] = useState<MenuState>();
  const [accountSelected, use] = useAccount(site, folder);
  // konto, z którego właśnie przechodzisz na inne
  const [previous, setPrevious] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const read = () =>
    invoke<Status>('repo_status', { site, folder }).then(
      (found) => (setStatus(found), setUnread('')),
      (error) => {
        setUnread(String(error));
        missingPrograms().then((missing) => setNoGit(missing.includes('git')), () => {});
      },
    );
  useEffect(() => void read(), [folder, busy]);

  // po wpisaniu kodu w przeglądarce karta sama zauważy logowanie
  useEffect(() => {
    if (!code) return;
    if (status?.account && status.account !== previous) {
      // nowe konto wybrałeś logując się, więc nie pytamy drugi raz
      if (previous) (use(), setPrevious(null), setCode(''));
      return;
    }
    const timer = setInterval(read, 3000);
    return () => clearInterval(timer);
  }, [code, status?.account, previous]);


  const login = () => {
    setFailed('');
    invoke<string>('repo_login', { site, folder }).then(
      (found) => {
        setCode(found);
        // kod od razu w schowku: w przeglądarce wystarczy Ctrl+V
        void navigator.clipboard?.writeText(found).then(() => setCopied(true), () => {});
        invoke('open_url', { url: device });
      },
      (error) => setFailed(String(error)),
    );
  };

  // przed pierwszą wysyłką z koordo hosting znamy tylko z ostatniego commita
  const host = auto ?? status?.host;
  const account = status?.account;
  const repo = status?.repo;
  const chosen = accountSelected || !!repo;
  const repoName = name ?? status?.name ?? '';
  const files = status?.files ?? [];
  const suggested = repo ? commitMessage(commits, files) : 'Initial commit';
  const nothing = !!status && !!repo && !files.length && !status.unpushed;

  const visibility = (value: boolean) => (value ? t('public', 'publiczne', 'público') : t('private', 'prywatne', 'privado'));

  const publish = () => {
    setSending(true);
    setFailed('');
    invoke<{ url: string; sha: string }>('repo_publish', { site, folder, name: repoName, private: !open, message: message ?? suggested, hold: !!host && !deploy })
      .then(
        ({ url, sha }) => {
          // bez wdrożenia: zmiany czekają na gałęzi koordo-preview, główna i strona bez zmian
          if (host && !deploy) return setHeld(true);
          setSent(url);
          window.dispatchEvent(new CustomEvent('pushed', { detail: { site, folder, sha, title: (message ?? suggested).split('\n')[0] } }));
          window.dispatchEvent(new Event('project-changed'));
          close();
        },
        (error) => setFailed(String(error)),
      )
      .finally(() => {
        setSending(false);
        read();
      });
  };

  return (
    <article className="message" data-card={site}>
      <Avatar name="koordo" color="" />
      <div className="body">
        <CardHeader />
        <IntegrationCard className="supabase-card github">
          <div className="title">
            <Mark service={site} />
            {title}
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>

          {!status && noGit ? (
            <SupabaseStep pending icon={icons.download} title="Git" detail={t('Not installed', 'Nie zainstalowano', 'No instalado')}>
              <Get program="git" done={read} />
            </SupabaseStep>
          ) : !status ? (
            <Row state={unread ? 'failed' : 'now'} text={unread ? t('Could not check the account', 'Nie udało się sprawdzić konta', 'No se pudo comprobar la cuenta') : t('Checking your account…', 'Sprawdzam konto…', 'Comprobando tu cuenta…')} />
          ) : !status.cli ? (
            <SupabaseStep pending icon={icons.download} title={cli} detail={t('Not installed', 'Nie zainstalowano', 'No instalado')}>
              <Get program={program} done={read} />
            </SupabaseStep>
          ) : account && !previous ? (
            <SupabaseStep pending={!chosen} icon={icons.person} title={t('Account', 'Konto', 'Cuenta')} detail={account}>
              <button className="action quiet" onClick={() => (setPrevious(account), login())}>
                {t('Another account', 'Inne konto', 'Otra cuenta')}
              </button>
              {!chosen && (
                <button className="action" onClick={use}>
                  {t('Use this one', 'Użyj tego', 'Usar esta')}
                </button>
              )}
            </SupabaseStep>
          ) : code ? (
            <SupabaseStep pending icon={icons.person} title={t('Enter this code', 'Wpisz ten kod', 'Introduce este código')} detail={<code className="login-code">{code}</code>}>
              <button className="action quiet" onClick={() => void navigator.clipboard?.writeText(code).then(() => setCopied(true))}>
                {copied ? t('Copied', 'Skopiowano', 'Copiado') : t('Copy', 'Kopiuj', 'Copiar')}
              </button>
              <button className="action" onClick={() => invoke('open_url', { url: device })}>
                {`${t('Open', 'Otwórz', 'Abrir')} ${title}`}
              </button>
            </SupabaseStep>
          ) : (
            <SupabaseStep pending icon={icons.person} title={t('Account', 'Konto', 'Cuenta')} detail={failed ? t('Could not sign in', 'Nie udało się zalogować', 'No se pudo iniciar sesión') : t('Not signed in', 'Nie zalogowano', 'Sin iniciar sesión')}>
              <button className="action" onClick={login}>
                {t('Sign in', 'Zaloguj', 'Iniciar sesión')}
              </button>
            </SupabaseStep>
          )}

          {account && chosen && status && !sent && (
            <>
              {repo ? (
                <SupabaseStep title={t('Repository', 'Repozytorium', 'Repositorio')} detail={repo}>
                  <Web url={`https://${site}.com/${repo}`} />
                </SupabaseStep>
              ) : (
                <SupabaseStep
                  pending
                  icon={icons.folder}
                  title={t('New repository', 'Nowe repozytorium', 'Nuevo repositorio')}
                  detail={
                    <span className="fields">
                      <input aria-label={t('Repository name', 'Nazwa repozytorium', 'Nombre del repositorio')} value={repoName} onChange={(e) => setName(e.target.value)} />
                      <button
                        className="pick"
                        aria-label={t('Visibility', 'Widoczność', 'Visibilidad')}
                        aria-haspopup="menu"
                        onClick={(e) => {
                          const box = e.currentTarget.getBoundingClientRect();
                          setMenu({ x: box.left, y: box.bottom + 4, anchor: box, items: () => [false, true].map((value) => ({ label: visibility(value), checked: value === open, onClick: () => setOpen(value) })) });
                        }}
                      >
                        <span>{visibility(open)}</span>
                        <span className="arrow">⌄</span>
                      </button>
                    </span>
                  }
                />
              )}
              {(files.length > 0 || status.blocked.length > 0 || (open && status.ownEmail && !repo)) && (
                <div className="repo-changes">
                  {files.length > 0 && (
                    <>
                      <details className="files">
                        <summary>
                          {t('Files to send', 'Pliki do wysłania', 'Archivos a enviar')}: {files.length}
                          {status.skipped > 0 && ` · ${t('kept private', 'zostaje u Ciebie', 'se quedan privados')}: ${status.skipped}`}
                        </summary>
                        <pre>{files.join('\n')}</pre>
                      </details>
                      <div className="fields">
                        <textarea
                          rows={Math.min(6, (message ?? suggested).split('\n').length)}
                          aria-label={t('Commit message', 'Opis zmiany', 'Mensaje del commit')}
                          placeholder={t('Commit message', 'Opis zmiany', 'Mensaje del commit')}
                          value={message ?? suggested}
                          onChange={(e) => setMessage(e.target.value)}
                        />
                      </div>
                      {host && (
                        <div className="row">
                          <label className="step">
                            <input type="checkbox" checked={deploy} onChange={(e) => (setDeploy(e.target.checked), setHeld(false))} />
                            <span>{t('Update the live site on', 'Zaktualizuj od razu stronę na', 'Actualizar el sitio publicado en')} <Mark service={host === 'Vercel' ? 'vercel' : 'cloudflare'} />{host}</span>
                          </label>
                        </div>
                      )}
                      {held && <p className="hint">{t('Sent to the koordo-preview branch. The live site is unchanged.', 'Wysłane na gałąź koordo-preview. Działająca strona bez zmian.', 'Enviado a la rama koordo-preview. El sitio publicado no cambia.')}</p>}
                    </>
                  )}
                  {status.blocked.length > 0 && <Row state="failed" text={`${t('Looks like a key in', 'Wygląda na klucz w', 'Parece que hay una clave en')}: ${status.blocked.join(', ')}`} />}
                  {open && status.ownEmail && !repo && (
                    <small>{t('Earlier commits carry your e-mail and will be public.', 'Wcześniejsze commity mają Twój e-mail i będą publiczne.', 'Los commits anteriores llevan tu correo y serán públicos.')}</small>
                  )}
                </div>
              )}
            </>
          )}

          {!sending && (sent || nothing) ? (
            <SupabaseStep title={t('Changes', 'Zmiany', 'Cambios')} detail={sent ? t('Sent', 'Wysłane', 'Enviado') : t(`Everything is on ${title}`, `Wszystko jest na ${title}ie`, `Todo está en ${title}`)}>
              {/* zwykle adres ma już wiersz repozytorium */}
              {(sent || !account) && <Web url={sent || `https://${site}.com/${repo}`} />}
            </SupabaseStep>
          ) : (
            account &&
            chosen &&
            status && (
              <SupabaseStep pending icon={icons.upload} title={t('Changes', 'Zmiany', 'Cambios')} detail={<span role="status">{sending ? t('Sending…', 'Wysyłam…', 'Enviando…') : failed ? t('Not sent', 'Nie wysłano', 'No enviado') : busy ? t('Waiting for the team to finish', 'Czekam, aż zespół skończy', 'Esperando a que termine el equipo') : status.blocked.length ? t('Remove the key first', 'Najpierw usuń klucz', 'Primero quita la clave') : t('Ready to send', 'Gotowe do wysłania', 'Listo para enviar')}</span>}>
                <button className="action" disabled={sending || busy || status.blocked.length > 0 || (!files.length && !status.unpushed)} onClick={publish}>
                  {t('Send', 'Wyślij', 'Enviar')}
                </button>
              </SupabaseStep>
            )
          )}

          {site === 'gitlab' && account && chosen && repo && <McpLogin service="gitlab" folder={folder} />}
          {(failed || unread) && <pre>{failed || unread}</pre>}
        </IntegrationCard>
        {menu && <Menu menu={menu} close={() => setMenu(undefined)} />}
      </div>
    </article>
  );
}
