// Karta GitHub w czacie: konto, repozytorium, lista plików i wysyłka po Twoim kliknięciu.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Avatar, Web } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';
import { commitMessage, type Commit } from './state.ts';

type Status = {
  gh: boolean;
  account: string | null;
  repo: string | null;
  files: string[];
  skipped: number;
  blocked: string[];
  unpushed: number;
  ownEmail: boolean;
  name: string;
};

const DEVICE = 'https://github.com/login/device';

/** `busy`: agenci pracują, więc pliki mogą być w połowie zmiany. */
export function GitHub({ folder, commits, auto, busy, close }: { folder: string; commits?: Commit[]; auto?: boolean; busy: boolean; close: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState('');
  const [failed, setFailed] = useState('');
  const [unread, setUnread] = useState('');
  const [name, setName] = useState<string>();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState<string>();
  const [deploy, setDeploy] = useState(true);
  const [held, setHeld] = useState(false);
  const card = useRef<HTMLElement>(null);

  const read = () =>
    invoke<Status>('github_status', { folder }).then(
      (found) => (setStatus(found), setUnread('')),
      (error) => setUnread(String(error)),
    );
  useEffect(() => void read(), [folder, busy]);

  // po wpisaniu kodu w przeglądarce karta sama zauważy logowanie
  useEffect(() => {
    if (!code || status?.account) return;
    const timer = setInterval(read, 3000);
    return () => clearInterval(timer);
  }, [code, status?.account]);

  useLayoutEffect(() => {
    card.current?.scrollIntoView({ block: 'nearest' });
  }, [status, code, sending, failed]);

  const login = () => {
    setFailed('');
    invoke<string>('github_login', { folder }).then(
      (found) => {
        setCode(found);
        invoke('open_url', { url: DEVICE });
      },
      (error) => setFailed(String(error)),
    );
  };

  const account = status?.account;
  const repo = status?.repo;
  const repoName = name ?? status?.name ?? '';
  const files = status?.files ?? [];
  const suggested = repo ? commitMessage(commits, files) : 'Initial commit';
  const nothing = !!status && !!repo && !files.length && !status.unpushed;

  const publish = () => {
    setSending(true);
    setFailed('');
    invoke<{ url: string; sha: string }>('github_publish', { folder, name: repoName, private: !open, message: message ?? suggested, hold: !!auto && !deploy })
      .then(
        ({ url, sha }) => {
          // bez wdrożenia: zmiany czekają na gałęzi koordo-preview, główna i strona bez zmian
          if (auto && !deploy) return setHeld(true);
          setSent(url);
          window.dispatchEvent(new CustomEvent('pushed', { detail: { folder, sha, title: (message ?? suggested).split('\n')[0] } }));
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
    <article className="message" ref={card}>
      <Avatar name="koordo" color="" />
      <div className="body">
        <header>
          <strong>koordo</strong>
        </header>
        <div className="card cloud github">
          <div className="title">
            <Mark service="github" />
            GitHub
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>

          {!status ? (
            <Row state="now" text={t('Checking your account…', 'Sprawdzam konto…', 'Comprobando tu cuenta…')} />
          ) : !status.gh ? (
            <Row state="failed" text={t('Install GitHub CLI first: cli.github.com', 'Najpierw zainstaluj GitHub CLI: cli.github.com', 'Primero instala GitHub CLI: cli.github.com')} />
          ) : account ? (
            <Row state="done" text={`${t('Account', 'Konto', 'Cuenta')}: ${account}`} />
          ) : code ? (
            <Row state="now" text={`${t('Enter this code', 'Wpisz ten kod', 'Introduce este código')}: ${code}`}>
              <button className="action" onClick={() => invoke('open_url', { url: DEVICE })}>
                {t('Open GitHub', 'Otwórz GitHub', 'Abrir GitHub')}
              </button>
            </Row>
          ) : (
            <Row state="wait" text={t('Sign in to your account', 'Zaloguj się na swoje konto', 'Inicia sesión en tu cuenta')}>
              <button className="action" onClick={login}>
                {t('Sign in', 'Zaloguj', 'Iniciar sesión')}
              </button>
            </Row>
          )}

          {account && status && !sent && (
            <>
              {repo ? (
                <Row state="done" text={repo} />
              ) : (
                <>
                  <Row state="wait" text={t('New repository', 'Nowe repozytorium', 'Nuevo repositorio')} />
                  <div className="fields">
                    <input aria-label={t('Repository name', 'Nazwa repozytorium', 'Nombre del repositorio')} value={repoName} onChange={(e) => setName(e.target.value)} />
                    <select aria-label={t('Visibility', 'Widoczność', 'Visibilidad')} value={open ? 'public' : 'private'} onChange={(e) => setOpen(e.target.value === 'public')}>
                      <option value="private">{t('private', 'prywatne', 'privado')}</option>
                      <option value="public">{t('public', 'publiczne', 'público')}</option>
                    </select>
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
                  {auto && (
                    <div className="row">
                      <label className="step">
                        <input type="checkbox" checked={deploy} onChange={(e) => (setDeploy(e.target.checked), setHeld(false))} />
                        <span>{t('Update the live site on', 'Zaktualizuj od razu stronę na', 'Actualizar el sitio publicado en')} <Mark service="cloudflare" />Cloudflare</span>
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
            <Row state="done" text={sent ? t('Sent', 'Wysłane', 'Enviado') : t('Everything is on GitHub', 'Wszystko jest na GitHubie', 'Todo está en GitHub')}>
              <Web url={sent || `https://github.com/${repo}`} />
            </Row>
          ) : (
            account &&
            status && (
              <Row state={failed ? 'failed' : 'wait'} text={failed ? t('Not sent', 'Nie wysłano', 'No enviado') : busy ? t('Waiting for the team to finish', 'Czekam, aż zespół skończy', 'Esperando a que termine el equipo') : t('Ready to send', 'Gotowe do wysłania', 'Listo para enviar')}>
                <button className="action" disabled={busy || status.blocked.length > 0 || (!files.length && !status.unpushed)} onClick={publish}>
                  {t('Send', 'Wyślij', 'Enviar')}
                </button>
              </Row>
            )
          )}

          {(failed || unread) && <pre>{failed || unread}</pre>}
        </div>
      </div>
    </article>
  );
}
