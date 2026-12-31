import { invoke } from '@tauri-apps/api/core';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { chime, notifyOn, soundOn } from './alerts.ts';
import { friendChat, friends, useRemote, type FriendAction, type FriendMessage } from './remote.ts';
import { clock } from './state.ts';
import { lang, t } from './i18n.ts';

const presence = (online?: boolean) => (online ? t('Online', 'Dostępny', 'En línea') : t('Offline', 'Niedostępny', 'Desconectado'));

function FriendFace({ handle, online }: { handle: string; online?: boolean }) {
  return <span className="friend-face"><span className="face">{handle[0].toUpperCase()}</span><i className={online ? 'dot on' : 'dot'} /></span>;
}

export const unread = (data: ReturnType<typeof useRemote>['friends']) => data?.links.reduce((sum, l) => sum + (l.unread ?? 0), 0) ?? 0;

/** Przycisk na lewym pasku. Zawsze na ekranie, więc to on daje znać o nowej wiadomości. */
export function FriendsButton({ open }: { open: () => void }) {
  const { friends: data } = useRemote();
  const count = unread(data);
  const before = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!data) return void (before.current = undefined);
    const last = before.current;
    before.current = count;
    // pierwszy odczyt to stan zastany; rozmowa otwarta na wierzchu sama pokaże wiadomość
    if (last === undefined || count <= last || data.hidden || !notifyOn()) return;
    if (document.hasFocus() && document.querySelector('.friend-chat')) return;
    if (soundOn()) chime();
    const from = data.links.filter((l) => l.unread).map((l) => l.handle).join(', ');
    invoke('card_show', { card: { folder: '', kind: 'done', channel: 'friends', title: from, body: t('New message', 'Nowa wiadomość', 'Mensaje nuevo') } }).catch(console.error);
  }, [data, count]);
  const name = t('Friends', 'Znajomi', 'Amigos');
  const label = count ? `${name} · ${t('unread', 'nieprzeczytane', 'sin leer')}: ${count}` : name;
  return (
    <button className="gear" title={label} aria-label={label} onClick={open}>
      {count > 0 && <i className="tally">{count > 9 ? '9+' : count}</i>}
      <svg viewBox="0 0 24 24"><circle cx="9" cy="8.5" r="3.5" /><path d="M2.5 20c.6-4 3.2-6 6.5-6s5.9 2 6.5 6M16 5.3a3.5 3.5 0 0 1 0 6.4M18.5 14.5c1.7.9 2.7 2.7 3 5.5" /></svg>
    </button>
  );
}

const when = (at: string) => {
  const date = new Date(at);
  return date.toDateString() === new Date().toDateString() ? clock(+date) : `${date.toLocaleDateString(lang, { day: 'numeric', month: 'short' })}, ${clock(+date)}`;
};

/** Rozmowa ze znajomym. */
function FriendChat({ handle, online, back }: { handle: string; online?: boolean; back: () => void }) {
  const { news } = useRemote();
  const [list, setList] = useState<FriendMessage[]>();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const failed = () => t('Could not load the messages.', 'Nie udało się wczytać wiadomości.', 'No se pudieron cargar los mensajes.');

  useEffect(() => {
    // odczyt oznacza wiadomości jako przeczytane, więc czeka, aż ktoś naprawdę patrzy
    const load = () => void (document.hasFocus() && friendChat(handle).then((all) => (setList(all), setError('')), () => setError(failed())));
    load();
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, [handle, news]);
  useEffect(() => field.current?.focus(), []);
  const last = list?.at(-1)?.id;
  useLayoutEffect(() => { if (end.current) end.current.scrollTop = end.current.scrollHeight; }, [last]);

  const send = () => {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    setError('');
    friendChat(handle, body)
      .then((all) => (setList(all), setText('')))
      .catch((e) => setError(String(e?.message).includes('Too many')
        ? t('Too many messages. Wait a minute.', 'Za dużo wiadomości naraz. Odczekaj minutę.', 'Demasiados mensajes. Espera un minuto.')
        : t('Not sent. Try again.', 'Nie wysłano. Spróbuj ponownie.', 'No enviado. Inténtalo de nuevo.')))
      .finally(() => (setBusy(false), field.current?.focus()));
  };
  return (
    <section className="friend-chat" aria-label={handle}>
      <header>
        <button type="button" className="leave" aria-label={t('Back to friends', 'Wróć do znajomych', 'Volver a amigos')} onClick={back}><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" /></svg></button>
        <FriendFace handle={handle} online={online} />
        <div><b>{handle}</b><small>{presence(online)}</small></div>
      </header>
      <div className="talk" ref={end} role="log" tabIndex={0} aria-label={t('Messages', 'Wiadomości', 'Mensajes')}>
        {!list && !error && <small>{t('Loading…', 'Wczytuję…', 'Cargando…')}</small>}
        {list?.length === 0 && <small>{t('No messages yet. Say hello.', 'Nie ma jeszcze wiadomości. Napisz pierwszą.', 'Aún no hay mensajes. Escribe el primero.')}</small>}
        {list?.map((m) => <p key={m.id} className={m.mine ? 'mine' : undefined}><span>{m.text}</span><small>{when(m.at)}</small></p>)}
      </div>
      {error && <small role="alert">{error}</small>}
      <form onSubmit={(e) => (e.preventDefault(), send())}>
        <textarea ref={field} rows={1} maxLength={2000} value={text} aria-label={t('Message', 'Wiadomość', 'Mensaje')} placeholder={t('Message', 'Napisz do', 'Mensaje para') + ' ' + handle}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
        <button className="act" disabled={busy || !text.trim()}>{t('Send', 'Wyślij', 'Enviar')}</button>
      </form>
      <small>{t('Messages are stored on the Koordo server and are not end-to-end encrypted.', 'Wiadomości są zapisane na serwerze Koordo i nie są szyfrowane end-to-end.', 'Los mensajes se guardan en el servidor de Koordo y no están cifrados de extremo a extremo.')}</small>
    </section>
  );
}

export function Friends() {
  const { friends: data } = useRemote();
  const [open, setOpen] = useState<string>();
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(true); // lista wczytuje się od razu
  const [error, setError] = useState('');
  const pending = useRef(false);

  async function run(action: FriendAction, handle = '') {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const next = await friends(action, handle);
      if (next?.issue) {
        setError({
          taken: t('Name already taken.', 'Ten pseudonim jest zajęty.', 'Nombre ocupado.'),
          unknown: t('Name not found.', 'Nie znaleziono pseudonimu.', 'Nombre no encontrado.'),
          self: t('This is your name.', 'To Twój pseudonim.', 'Es tu nombre.'),
          exists: t('Already on your list.', 'Ta osoba jest już na liście poniżej.', 'Ya está en tu lista.'),
        }[next.issue]);
      } else if (action === 'invite' || action === 'register') setInput('');
    } catch (e) {
      setError((e as { code?: string })?.code === 'PGRST202'
        ? t('Friends are not configured on this server.', 'Na tym serwerze nie skonfigurowano znajomych.', 'Los amigos no están configurados en este servidor.')
        : t('Could not sync friends. Try again.', 'Nie udało się zsynchronizować znajomych. Spróbuj ponownie.', 'No se pudo sincronizar. Inténtalo de nuevo.'));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  useEffect(() => { void run('list'); }, []);

  const button = (action: FriendAction, label: string, handle?: string) => (
    <button type="button" className="act" disabled={busy} onClick={() => void run(action, handle)}>{label}</button>
  );
  const hint = data?.handle
    ? t('Friend’s username', 'Pseudonim znajomego', 'Nombre de tu amigo')
    : t('Your username', 'Twój pseudonim', 'Tu nombre de usuario');
  const talk = data?.links.find((l) => l.handle === open && l.state === 'friend');
  if (talk) return <FriendChat key={talk.handle} handle={talk.handle} online={talk.online} back={() => setOpen(undefined)} />;
  return (
    <section className="friends" aria-busy={busy}>
      <div className="row">
        <div>
          <b>{t('Your username', 'Twój pseudonim', 'Tu nombre de usuario')}</b>
          {data?.handle && <small>{data.handle}</small>}
        </div>
        {button('list', busy ? '…' : t('Refresh', 'Odśwież', 'Actualizar'))}
      </div>
      {data?.handle && data.hidden !== undefined && <label className="row mcp">
        <div>
          <b>{t('Do not disturb', 'Nie przeszkadzać', 'No molestar')}</b>
          <small>{t('Friends see you as offline and their messages arrive silently. Projects still notify you.', 'Znajomi widzą Cię jako niedostępnego, a ich wiadomości przychodzą po cichu. Projekty nadal powiadamiają.', 'Tus amigos te ven desconectado y sus mensajes llegan en silencio. Los proyectos siguen avisando.')}</small>
        </div>
        <input type="checkbox" role="switch" disabled={busy} checked={data.hidden} onChange={(e) => void run(e.target.checked ? 'hide' : 'show')} />
      </label>}
      {data && <>
        <small>{data.handle
          ? t('Friends have no access to your computer or projects.', 'Znajomi nie mają dostępu do Twojego komputera ani projektów.', 'Tus amigos no tienen acceso a tu equipo ni a tus proyectos.')
          : t('Choose a permanent username for invitations. Use 3–24 letters (a–z), digits or underscores.', 'Wybierz stały pseudonim do zaproszeń. Użyj 3–24 znaków (a–z, cyfry lub _).', 'Elige un nombre permanente para invitaciones. Usa 3–24 letras (a–z), números o guiones bajos.')}</small>
        <form className="row" onSubmit={(event) => {
          event.preventDefault();
          void run(data.handle ? 'invite' : 'register', input);
        }}>
          <input required disabled={busy} aria-label={hint} placeholder={hint} pattern="[a-zA-Z0-9_]{3,24}"
            maxLength={24} value={input} onChange={(event) => setInput(event.target.value)} />
          <button className="act" disabled={busy}>{data.handle
            ? t('Send request', 'Wyślij zaproszenie', 'Enviar solicitud')
            : t('Save username', 'Zapisz pseudonim', 'Guardar nombre')}</button>
        </form>
      </>}
      {error && <small role="alert">{error}</small>}
      {data?.links.map(({ handle, state, online, unread }) => (
        <div className="row" key={handle}>
          {state === 'friend' && online !== undefined && <FriendFace handle={handle} online={online} />}
          <div>
            <b>{handle}</b>
            <small>{state === 'friend' ? (online === undefined ? t('Friend', 'Znajomy', 'Amigo') : presence(online)) : state === 'sent'
              ? t('Request sent', 'Zaproszenie wysłane', 'Solicitud enviada')
              : t('Incoming request', 'Otrzymane zaproszenie', 'Solicitud recibida')}</small>
          </div>
          {state === 'received' ? <>
            {button('accept', t('Accept', 'Przyjmij', 'Aceptar'), handle)}
            {button('decline', t('Decline', 'Odrzuć', 'Rechazar'), handle)}
          </> : state === 'sent'
            ? button('cancel', t('Cancel request', 'Cofnij zaproszenie', 'Cancelar solicitud'), handle)
            : <>
              {online !== undefined && <button type="button" className="act" onClick={() => setOpen(handle)}>
                {t('Message', 'Napisz', 'Escribir')}{!!unread && <i className="tally">{unread > 9 ? '9+' : unread}</i>}
              </button>}
              {button('remove', t('Remove', 'Usuń', 'Eliminar'), handle)}
            </>}
        </div>
      ))}
    </section>
  );
}
