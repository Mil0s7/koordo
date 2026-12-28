import { useEffect, useRef, useState } from 'react';
import { friends, type FriendAction, type FriendsData } from './remote.ts';
import { t } from './i18n.ts';

export function Friends() {
  const [data, setData] = useState<FriendsData>();
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);

  async function run(action: FriendAction, handle = '') {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const next = await friends(action, handle);
      setData(next);
      if (next.issue) {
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
  return (
    <section className="friends" aria-busy={busy}>
      <div className="row">
        <div>
          <b>{t('Friends', 'Znajomi', 'Amigos')}</b>
          {data?.handle && <small>{t('Your username', 'Twój pseudonim', 'Tu nombre de usuario')} · {data.handle}</small>}
        </div>
        {button('list', busy ? '…' : t('Refresh', 'Odśwież', 'Actualizar'))}
      </div>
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
      {data?.links.map(({ handle, state }) => (
        <div className="row" key={handle}>
          <div>
            <b>{handle}</b>
            <small>{state === 'friend' ? t('Friend', 'Znajomy', 'Amigo') : state === 'sent'
              ? t('Request sent', 'Zaproszenie wysłane', 'Solicitud enviada')
              : t('Incoming request', 'Otrzymane zaproszenie', 'Solicitud recibida')}</small>
          </div>
          {state === 'received' ? <>
            {button('accept', t('Accept', 'Przyjmij', 'Aceptar'), handle)}
            {button('decline', t('Decline', 'Odrzuć', 'Rechazar'), handle)}
          </> : state === 'sent'
            ? button('cancel', t('Cancel request', 'Cofnij zaproszenie', 'Cancelar solicitud'), handle)
            : button('remove', t('Remove', 'Usuń', 'Eliminar'), handle)}
        </div>
      ))}
    </section>
  );
}
