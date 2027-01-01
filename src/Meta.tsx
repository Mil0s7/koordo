import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { t } from './i18n.ts';
import { metaRequest, useRemote, type MetaInfo } from './remote.ts';
import { folderName } from './state.ts';
import logo from './logos/meta.svg';

type Props = { folder: string; openAccount: () => void; trigger?: (open: () => void, hint: string) => ReactNode };

export function Meta(props: Props) {
  const { email } = useRemote();
  return <MetaControl {...props} key={JSON.stringify([props.folder, email])} signedIn={!!email} />;
}

function MetaControl({ folder, signedIn, trigger, openAccount }: Props & { signedIn: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<AbortController | null>(null);
  const statusRequest = useRef<AbortController | null>(null);
  const [info, setInfo] = useState<MetaInfo>({});
  const [busy, setBusy] = useState('');
  const [issue, setIssue] = useState('');
  const [confirm, setConfirm] = useState<'disconnect' | 'publish'>();
  const call = metaRequest(folder);
  const expired = !!info.expires && Date.now() >= info.expires;
  const draft = info.draft;
  const close = () => {
    if (busy === 'login' || busy === 'status') pending.current?.abort();
    setConfirm(undefined);
    setInfo(old => ({ ...old, pages: undefined, published: false }));
    dialog.current?.close();
  };
  async function run(action: string, args: Record<string, unknown> = {}) {
    if (!signedIn || pending.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    pending.current = controller;
    if (action === 'status') statusRequest.current = controller;
    setIssue('');
    setConfirm(undefined);
    setBusy(action);
    try {
      let result: MetaInfo;
      if (action === 'login') {
        const redirect = await invoke<string>('account_start');
        const cancel = () => { void invoke('account_cancel').catch(() => {}); };
        signal.addEventListener('abort', cancel, { once:true });
        try {
          signal.throwIfAborted();
          const start = await call('start', { redirect }, signal);
          if (!start.url?.startsWith('https://www.facebook.com/v27.0/dialog/oauth?')) {
            setIssue(start.issue || 'login');
            return;
          }
          signal.throwIfAborted();
          await invoke('open_url', { url: start.url });
          signal.throwIfAborted();
          const ticket = new URLSearchParams(await invoke<string>('account_wait')).get('ticket');
          signal.throwIfAborted();
          if (!ticket) { setIssue('login'); return; }
          result = await call('finish', { redirect, ticket }, signal);
        } finally {
          signal.removeEventListener('abort', cancel);
          if (!signal.aborted) cancel();
        }
      } else result = await call(action, args, signal);
      signal.throwIfAborted();
      if (result.issue) { setIssue(result.issue); return; }
      if (result.pages) {
        if (!result.pages.length) setIssue('pages');
        else setInfo(old => ({ ...old, pages:result.pages }));
        return;
      }
      setInfo(result);
      if (action !== 'status') window.dispatchEvent(new CustomEvent('meta-changed', { detail:{ folder, result } }));
    } catch {
      if (!signal.aborted) setIssue('failed');
    } finally {
      if (pending.current === controller) { pending.current = null; setBusy(''); }
    }
  }
  useEffect(() => {
    const changed = (event: Event) => {
      const { folder: target, result } = (event as CustomEvent).detail;
      if (target !== folder) return;
      statusRequest.current?.abort();
      setInfo(result);
      setIssue('');
      setConfirm(undefined);
    };
    window.addEventListener('meta-changed', changed);
    if (signedIn && localStorage.getItem('koordo.meta.'+folder)) void run('status');
    return () => { pending.current?.abort(); pending.current = null; window.removeEventListener('meta-changed', changed); };
  }, [folder, signedIn]);
  const open = () => { dialog.current?.showModal(); void run('status'); };
  const connect = t('Connect', 'Połącz', 'Conectar');
  const disconnect = t('Disconnect', 'Odłącz', 'Desconectar');
  const publish = t('Publish now', 'Opublikuj teraz', 'Publicar ahora');
  const hint = issue === 'setup' ? t('Setup required', 'Brak konfiguracji', 'Falta configurar')
    : expired ? t('Reconnect', 'Połącz ponownie', 'Reconectar')
    : draft ? t('Review draft', 'Sprawdź szkic', 'Revisar borrador') : info.page || connect;
  const failure = issue === 'setup' ? t('Meta login has not been configured on this Koordo server.', 'Logowanie Meta wymaga konfiguracji na serwerze Koordo.', 'Falta configurar Meta en este servidor de Koordo.')
    : issue === 'pages' ? t('No available Facebook Pages. Check your permissions.', 'Brak dostępnych stron Facebooka. Sprawdź uprawnienia.', 'No hay páginas disponibles. Revisa tus permisos.')
    : issue === 'publish' ? t('Check the page before retrying. Publication could not be confirmed.', 'Sprawdź profil przed ponowieniem. Nie udało się potwierdzić publikacji.', 'Comprueba el perfil antes de reintentar. No se pudo confirmar la publicación.')
    : issue === 'login' ? t('Sign-in was cancelled or timed out.', 'Anulowano logowanie lub upłynął jego czas.', 'Inicio de sesión cancelado o caducado.')
    : t('Check your connection and Meta permissions.', 'Sprawdź połączenie i uprawnienia Meta.', 'Revisa la conexión y los permisos de Meta.');
  const locked = !!busy && !['login','status'].includes(busy);
  const target = draft?.target === 'instagram' ? 'Instagram · @'+info.username : 'Facebook · '+info.page;
  return <>
    {trigger ? trigger(open, hint) : info.page && <button type="button" className="mcp" aria-haspopup="dialog" onClick={open}>
      <span className="service meta-icon"><img src={logo} alt="" /></span>
      <span className="who"><b>Meta</b><small>{hint}{info.agents && ' · MCP'}</small></span>
    </button>}
    {createPortal(<dialog ref={dialog} className="confirm meta-dialog" aria-label="Meta" onKeyDown={e => e.stopPropagation()}
      onCancel={e => { e.preventDefault(); if (!locked) close(); }}>
      <div>
        <h2><img src={logo} alt="" />Meta · {folderName(folder)}</h2>
        {!signedIn ? <p>{t('Sign in to Koordo to connect a Facebook Page and its Instagram account.', 'Zaloguj się do Koordo, aby połączyć stronę Facebooka i przypisane do niej konto Instagram.', 'Inicia sesión en Koordo para conectar una página de Facebook y su cuenta de Instagram.')}</p>
          : busy ? <p role="status">{busy === 'login' ? t('Finish sign-in in your browser…','Dokończ logowanie w przeglądarce…','Termina el inicio de sesión en tu navegador…') : t('Working…','Przetwarzanie…','Procesando…')}</p>
          : issue ? <p role="alert">{failure}</p>
          : info.pages ? <>
            <p>{t('Choose one Page for this project.', 'Wybierz stronę dla tego projektu.', 'Elige una página para este proyecto.')}</p>
            {info.pages.map(p => <button className="meta-page" key={p.choice} onClick={() => run('select',{choice:p.choice})}>{p.page}{p.username && ' · @'+p.username}</button>)}
          </> : !info.page ? <p>{t('Choose a Facebook Page and its linked Instagram professional account. Approve posts in Koordo before publication.',
            'Wybierz stronę Facebooka i powiązane z nią profesjonalne konto na Instagramie. Każdy post zatwierdzasz w Koordo przed publikacją.',
            'Elige una página de Facebook y su cuenta profesional de Instagram. Aprueba cada publicación en Koordo.')}</p>
          : confirm === 'disconnect' ? <p>{t('Disconnect the Page and remove its draft?', 'Odłączyć stronę i usunąć jej szkic?', '¿Desconectar la página y eliminar el borrador?')} <strong>{info.page}</strong></p>
          : <>
            {!confirm && <>
              <p><strong>{info.page}</strong>{info.username && ' · @'+info.username}</p>
              {expired ? <p>{t('Access expired. Disconnect and sign in again.', 'Dostęp wygasł. Odłącz stronę i zaloguj się ponownie.', 'Acceso caducado. Desconecta e inicia sesión de nuevo.')}</p>
                : <label className="meta-agents"><input type="checkbox" role="switch" checked={!!info.agents}
                  onChange={e => run('agents',{link:info.link,enabled:e.target.checked})} />
                  {t('MCP · Allow agents to read posts and prepare drafts', 'MCP · Pozwól agentom czytać posty i tworzyć szkice', 'MCP · Permitir leer publicaciones y preparar borradores')}</label>}
              {info.published && <p role="status">{t('Published.', 'Opublikowano.', 'Publicado.')}</p>}
            </>}
            {draft && <section>
              <strong>{target}</strong>
              <p dir="auto">{draft.text}</p>
              {draft.image && <p className="kept">{draft.image}</p>}
              {confirm === 'publish' ? <p>{t('Publish this post publicly now?', 'Opublikować teraz ten post publicznie?', '¿Publicar este contenido ahora?')}</p>
                : <div className="buttons">
                  <button onClick={() => run('discard',{link:info.link,id:draft.id})}>{t('Discard draft','Odrzuć szkic','Descartar')}</button>
                  <button disabled={expired} onClick={() => setConfirm('publish')}>{t('Review post','Sprawdź post','Revisar publicación')}</button>
                </div>}
            </section>}
          </>}
        <div className="buttons">
          <button disabled={locked} onClick={() => confirm ? setConfirm(undefined) : close()}>{confirm || busy === 'login' ? t('Cancel','Anuluj','Cancelar') : t('Close','Zamknij','Cerrar')}</button>
          {!signedIn ? <button className="primary" onClick={() => { close(); openAccount(); }}>{t('Sign in to Koordo','Zaloguj się do Koordo','Iniciar sesión en Koordo')}</button>
            : busy || issue === 'setup' || info.pages && !issue ? null
            : issue ? <button onClick={() => run('status')}>{t('Refresh','Odśwież','Actualizar')}</button>
            : confirm === 'publish' ? <button className="primary" onClick={() => run('publish',{link:info.link,id:draft?.id})}>{publish}</button>
            : confirm === 'disconnect' ? <button className="destroy" onClick={() => run('disconnect',{link:info.link})}>{disconnect}</button>
            : info.page ? <button onClick={() => setConfirm('disconnect')}>{disconnect}</button>
            : <button className="primary" onClick={() => run('login')}>{connect}</button>}
        </div>
      </div>
    </dialog>,document.body)}
  </>;
}
