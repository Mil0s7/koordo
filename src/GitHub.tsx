// Karta GitHub albo GitLab w czacie: konto, repozytorium, lista plików i wysyłka po Twoim kliknięciu.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { IntegrationCard } from './IntegrationCard.tsx';
import { AccountRow, useAccount } from './Account.tsx';
import { Avatar, Web } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { t } from './i18n.ts';
import { Get, missingPrograms } from './Install.tsx';
import { Mark } from './Mark.tsx';
import { Menu, type MenuState } from './Menu.tsx';
import { McpLogin } from './McpLogin.tsx';
import { commitMessage, type Commit, type Host } from './state.ts';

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
        <header>
          <strong>koordo</strong>
        </header>
        <IntegrationCard className="github">
          <div className="title">
            <Mark service={site} />
            {title}
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>

          {!status && noGit ? (
            <Row state="failed" text={t('Install Git first', 'Najpierw zainstaluj Git', 'Primero instala Git')}>
              <Get program="git" done={read} />
            </Row>
          ) : !status ? (
            <Row state={unread ? 'failed' : 'now'} text={unread ? t('Could not check the account', 'Nie udało się sprawdzić konta', 'No se pudo comprobar la cuenta') : t('Checking your account…', 'Sprawdzam konto…', 'Comprobando tu cuenta…')} />
          ) : !status.cli ? (
            <Row state="failed" text={`${t('Install first', 'Najpierw zainstaluj', 'Primero instala')}: ${cli}`}>
              <Get program={program} done={read} />
            </Row>
          ) : account && !previous ? (
            <AccountRow name={account} chosen={chosen} use={use} other={() => (setPrevious(account), login())} />
          ) : code ? (
            <Row state="now" text={`${t('Enter this code', 'Wpisz ten kod', 'Introduce este código')}: ${code}`}>
              <button className="action" onClick={() => void navigator.clipboard?.writeText(code).then(() => setCopied(true))}>
                {copied ? t('Copied', 'Skopiowano', 'Copiado') : t('Copy', 'Kopiuj', 'Copiar')}
              </button>
              <button className="action" onClick={() => invoke('open_url', { url: device })}>
                {`${t('Open', 'Otwórz', 'Abrir')} ${title}`}
              </button>
            </Row>
          ) : (
            <Row state={failed ? 'failed' : 'wait'} text={t('Sign in to your account', 'Zaloguj się na swoje konto', 'Inicia sesión en tu cuenta')}>
              <button className="action" onClick={login}>
                {t('Sign in', 'Zaloguj', 'Iniciar sesión')}
              </button>
            </Row>
          )}

          {account && chosen && status && !sent && (
            <>
              {repo ? (
                <Row state="done" text={repo} />
              ) : (
                <>
                  <Row state="wait" text={t('New repository', 'Nowe repozytorium', 'Nuevo repositorio')} />
                  <div className="fields">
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
                  </div>
                </>
              )}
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
            </>
          )}

          {sending ? (
            <Row state="now" text={t('Sending…', 'Wysyłam…', 'Enviando…')} />
          ) : sent || nothing ? (
            <Row state="done" text={sent ? t('Sent', 'Wysłane', 'Enviado') : t(`Everything is on ${title}`, `Wszystko jest na ${title}ie`, `Todo está en ${title}`)}>
              <Web url={sent || `https://${site}.com/${repo}`} />
            </Row>
          ) : (
            account &&
            chosen &&
            status && (
              <Row state={failed ? 'failed' : 'wait'} text={failed ? t('Not sent', 'Nie wysłano', 'No enviado') : busy ? t('Waiting for the team to finish', 'Czekam, aż zespół skończy', 'Esperando a que termine el equipo') : t('Ready to send', 'Gotowe do wysłania', 'Listo para enviar')}>
                <button className="action" disabled={busy || status.blocked.length > 0 || (!files.length && !status.unpushed)} onClick={publish}>
                  {t('Send', 'Wyślij', 'Enviar')}
                </button>
              </Row>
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
