import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ICON, Mark } from './Mark.tsx';
import { invoke } from '@tauri-apps/api/core';
import { t } from './i18n.ts';
import { checked, instagramLogin, InstagramSetupError, type InstagramResult } from './instagramLogin.ts';
import { instagramRequest, useRemote } from './remote.ts';
import { folderName } from './state.ts';

type Props = { folder: string; openAccount: () => void; trigger?: (open: () => void, hint: string) => ReactNode };

export function Instagram(props: Props) {
  const { email } = useRemote();
  return <InstagramRow key={JSON.stringify([props.folder, email])} {...props} signedIn={!!email} />;
}

function InstagramRow({ folder, openAccount, signedIn, trigger }: Props & { signedIn: boolean }) {
  const modal = useRef<HTMLDialogElement>(null);
  const pending = useRef<AbortController | null>(null);
  const statusRequest = useRef<AbortController | null>(null);
  const [account, setAccount] = useState<InstagramResult>({});
  const [error, setError] = useState<Error>();
  const needsSetup = error instanceof InstagramSetupError;
  const [busy, setBusy] = useState<'status' | 'login' | 'save' | 'disconnect'>();
  const [confirm, setConfirm] = useState(false);
  const expired = !!account.expires && Date.now() >= account.expires;
  const call = instagramRequest(folder);

  async function run(action: 'status' | 'login' | 'disconnect') {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    if (action === 'status') statusRequest.current = controller;
    setError(undefined);
    setBusy(action);
    try {
      const result = action === 'login' ? await instagramLogin((step, args) => {
        if (step === 'finish') setBusy('save');
        return call(step, args);
      }, {
        start: () => invoke('account_start'), open: url => invoke('open_url', { url }),
        wait: () => invoke('account_wait'), cancel: () => invoke('account_cancel'),
      }, controller.signal) : checked(await call(action));
      if (!controller.signal.aborted) {
        setAccount(result);
        setConfirm(false);
        if (action !== 'status') window.dispatchEvent(new CustomEvent('instagram-changed', { detail: { folder, result } }));
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e : Error(t('Connection failed.', 'Nie udało się połączyć.', 'No se pudo conectar.')));
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(undefined);
      }
    }
  }

  useEffect(() => {
    const changed = (event: Event) => {
      const { folder: target, result } = (event as CustomEvent<{ folder: string; result: InstagramResult }>).detail;
      if (target !== folder) return;
      statusRequest.current?.abort();
      setAccount(result);
      setError(undefined);
    };
    window.addEventListener('instagram-changed', changed);
    if (signedIn && localStorage.getItem('koordo.instagram.' + folder)) void run('status');
    return () => {
      window.removeEventListener('instagram-changed', changed);
      pending.current?.abort();
      pending.current = null;
    };
  }, [folder, signedIn]);

  const close = () => {
    if (busy === 'login') pending.current?.abort();
    setConfirm(false);
    modal.current?.close();
  };
  const connect = t('Connect', 'Połącz', 'Conectar');
  const disconnect = t('Disconnect', 'Odłącz', 'Desconectar');
  const name = account.username && '@' + account.username;
  const open = () => {
    modal.current?.showModal();
    if (signedIn && !busy) void run('status');
  };
  const hint = needsSetup ? t('Setup required', 'Brak konfiguracji', 'Falta configurar') : expired ? t('Reconnect', 'Połącz ponownie', 'Reconectar') : error ? t('Check connection', 'Sprawdź połączenie', 'Revisar conexión') : name || connect;
  return <>
    {trigger ? trigger(open, name && !expired && !error ? t('Connected', 'Połączono', 'Conectado') : hint) :
      name && <button type="button" className="mcp instagram" aria-haspopup="dialog" onClick={open}>
        <span className="service" style={{ background: ICON.instagram }}><Mark service="instagram" white /></span>
        <span className="who"><b>Instagram</b><small>{hint}</small></span>
      </button>}
    {createPortal(<dialog className="confirm instagram-dialog" ref={modal} aria-label="Instagram"
      onKeyDown={e => e.stopPropagation()}
      onCancel={e => { e.preventDefault(); if (busy !== 'save' && busy !== 'disconnect') close(); }}>
      <div>
        <h2>Instagram · {folderName(folder)}</h2>
        {!signedIn ? <p>{t('Sign in to Koordo to link your professional Instagram account to this project.', 'Zaloguj się do Koordo, aby połączyć profesjonalne konto na Instagramie z tym projektem.', 'Inicia sesión en Koordo para vincular tu cuenta profesional de Instagram a este proyecto.')}</p>
          : busy ? <p role="status">{busy === 'login' ? t('Continue in your browser…', 'Dokończ logowanie w przeglądarce…', 'Continúa en tu navegador…') : t('Checking connection…', 'Sprawdzam połączenie…', 'Comprobando conexión…')}</p>
          : error ? <p role="alert">{error.message}</p>
          : confirm ? <p>{t('Remove the saved Instagram connection for this project?', 'Usunąć zapisane połączenie z Instagramem dla tego projektu?', '¿Eliminar la conexión de Instagram guardada para este proyecto?')} <strong>{name}</strong></p>
          : name && !expired ? <p>{t('Connected account', 'Połączone konto', 'Cuenta conectada')} <strong>{name}</strong></p>
          : <>
            {expired && <p>{t('Access expired.', 'Dostęp wygasł.', 'El acceso ha caducado.')}</p>}
            <p>{t('Connect a Business or Creator account. Koordo will read your profile name and ID. This does not allow posting.', 'Połącz konto firmowe lub konto twórcy. Koordo odczyta nazwę i identyfikator profilu. Ta zgoda nie pozwala publikować postów.', 'Conecta una cuenta de empresa o creador. Koordo leerá el nombre y el identificador del perfil. Este permiso no permite publicar.')}</p>
          </>}
        <div className="buttons">
          <button disabled={busy === 'save' || busy === 'disconnect'} onClick={close}>{busy === 'login' || confirm ? t('Cancel', 'Anuluj', 'Cancelar') : t('Close', 'Zamknij', 'Cerrar')}</button>
          {!signedIn ? <button className="primary" onClick={() => { close(); openAccount(); }}>{t('Sign in to Koordo', 'Zaloguj się do Koordo', 'Iniciar sesión en Koordo')}</button>
            : !busy && !needsSetup && (error ? <button onClick={() => run('status')}>{t('Try again', 'Spróbuj ponownie', 'Reintentar')}</button>
            : confirm ? <button className="destroy" onClick={() => run('disconnect')}>{disconnect}</button>
            : <>
              {name && <button onClick={() => setConfirm(true)}>{disconnect}</button>}
              {(!name || expired) && <button className="primary" onClick={() => run('login')}>{connect}</button>}
            </>)}
        </div>
      </div>
    </dialog>, document.body)}
  </>;
}
