// Ustawienia programu: język i aktualizacja z GitHuba.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { Agents } from './Agents.tsx';
import { Avatar } from './Chat.tsx';
import { Mark } from './Mark.tsx';
import { AgentLimits, LimitSwitch, useUsage } from './Usage.tsx';
import { Pick, Spending } from './Spending.tsx';
import { Report } from './Report.tsx';
import { LANGS, lang, switchLang, t, type Lang } from './i18n.ts';
import { chime, notifyOn, setNotify, setSound, setTone, soundOn, tone, TONES, type Tone } from './alerts.ts';
import { setTheme, theme, type Theme } from './theme.ts';
import logo from './logos/logo.png';
import * as remote from './remote.ts';
import { act, web } from './web.ts';
import { hourFormat, setHourFormat, TITLES, visibleUpdates, type Accounts, type Cli, type HourFormat, type Project, type Tool } from './state.ts';
import { updateAllLabel } from './Tech.tsx';

type Update = { current: string; news: string[] };

const LANG_NAMES: Record<Lang, string> = { en: 'English', pl: 'Polski', es: 'Español' };

/** Flaga języka jako SVG, bo Windows nie rysuje emoji flag. */
function LangFlag({ id }: { id: Lang }) {
  return (
    <svg className="flag" viewBox="0 0 60 30" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {id === 'en' ? (
        <>
          <rect width="60" height="30" fill="#012169" />
          <path d="M0 0l60 30M60 0L0 30" stroke="#fff" strokeWidth="6" />
          <path d="M0 0l60 30M60 0L0 30" stroke="#c8102e" strokeWidth="4" />
          <path d="M30 0v30M0 15h60" stroke="#fff" strokeWidth="10" />
          <path d="M30 0v30M0 15h60" stroke="#c8102e" strokeWidth="6" />
        </>
      ) : id === 'es' ? (
        <>
          <rect width="60" height="30" fill="#aa151b" />
          <rect y="7.5" width="60" height="15" fill="#f1bf00" />
        </>
      ) : (
        <>
          <rect width="60" height="15" fill="#fff" />
          <rect y="15" width="60" height="15" fill="#dc143c" />
        </>
      )}
    </svg>
  );
}

/** Logowanie GitHubem albo dołączenie go do konta; zgoda jest w przeglądarce, więc w tym czasie można tylko anulować. */
function GithubButton({ link, fail }: { link?: boolean; fail: (message: string) => void }) {
  const [waiting, setWaiting] = useState(false);
  // zamknięte okno ustawień nie zostawia otwartego logowania
  useEffect(() => (waiting ? remote.cancelGithub : undefined), [waiting]);
  const go = () => {
    setWaiting(true);
    fail('');
    remote.github(!!link).catch((error) => fail(String(error.message ?? error))).finally(() => setWaiting(false));
  };
  return (
    <button type="button" className={link ? 'act' : 'github'} onClick={waiting ? remote.cancelGithub : go}>
      {!link && <Mark service="github" />}
      {waiting ? t('Waiting for the browser… Cancel', 'Czekam na przeglądarkę… Anuluj', 'Esperando al navegador… Cancelar') : link ? t('Connect', 'Połącz', 'Conectar') : t('Sign in with GitHub', 'Zaloguj przez GitHub', 'Iniciar sesión con GitHub')}
    </button>
  );
}

/** GitHub na stronie „Konto”. */
function GithubRow() {
  const { github, linked } = remote.useRemote();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  if (!github && !linked) return null;
  const unlink = () => {
    setBusy(true);
    setMessage('');
    remote.unlinkGithub().catch((error) => setMessage(String(error.message ?? error))).finally(() => setBusy(false));
  };
  return (
    <>
      <div className="row">
        <div>
          <b>GitHub</b>
          <small>
            {!linked
              ? t('Connect it to sign in with one click. The e-mail there can be different.', 'Połącz go, żeby logować się jednym kliknięciem. Mail może tam być inny.', 'Conéctalo para iniciar sesión con un clic. El correo puede ser distinto.')
              : linked.alone
                ? t(`Connected: ${linked.login}. This is your only way to sign in.`, `Połączono: ${linked.login}. To Twój jedyny sposób logowania.`, `Conectado: ${linked.login}. Es tu única forma de iniciar sesión.`)
                : t(`Connected: ${linked.login}`, `Połączono: ${linked.login}`, `Conectado: ${linked.login}`)}
          </small>
        </div>
        {!linked ? <GithubButton link fail={setMessage} /> : !linked.alone && (
          <button className="act" disabled={busy} onClick={unlink}>{t('Disconnect', 'Odłącz', 'Desconectar')}</button>
        )}
      </div>
      {message && <p className="note" role="alert">{message}</p>}
    </>
  );
}

/** Formularz logowania na konto Supabase, na stronie „Konto” w ustawieniach. */
function RemoteWork() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [up, setUp] = useState(false);
  const [show, setShow] = useState(false);
  const { github } = remote.useRemote();
  const go = (action: () => Promise<string | void>) => {
    setBusy(true);
    setMessage('');
    action()
      .then((text) => text && setMessage(text))
      .catch((error) => setMessage(String(error.message ?? error)))
      .finally(() => setBusy(false));
  };
  const eye = show ? (
    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24M1 1l22 22" />
  ) : (
    <>
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </>
  );
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    go(() =>
      up
        ? remote.signUp(email, password).then((now) => (now ? undefined : t('Check your e-mail to confirm the account.', 'Sprawdź e-mail, żeby potwierdzić konto.', 'Revisa tu correo para confirmar la cuenta.')))
        : remote.signIn(email, password),
    );
  };
  return (
    <form className="login" onSubmit={submit}>
      <img src={logo} alt="" />
      <h2>{up ? t('Create an account', 'Załóż konto', 'Crea una cuenta') : t('Welcome back!', 'Witaj ponownie!', '¡Hola de nuevo!')}</h2>
      <p className="sub">{up ? t('One account for the app and your browser.', 'Jedno konto dla aplikacji i przeglądarki.', 'Una sola cuenta para la app y tu navegador.') : t('Sign in to chat with Koordo from anywhere.', 'Zaloguj się, żeby rozmawiać z Koordo z dowolnego miejsca.', 'Inicia sesión para chatear con Koordo desde cualquier lugar.')}</p>
      <label>
        <span>E-mail <i>*</i></span>
        <input type="email" autoFocus required value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label>
        <span>{t('Password', 'Hasło', 'Contraseña')} <i>*</i></span>
        <div className="secret">
          <input type={show ? 'text' : 'password'} required value={password} onChange={(e) => setPassword(e.target.value)} />
          <button type="button" aria-label={show ? t('Hide password', 'Ukryj hasło', 'Ocultar contraseña') : t('Show password', 'Pokaż hasło', 'Mostrar contraseña')} onClick={() => setShow(!show)}>
            <svg viewBox="0 0 24 24">{eye}</svg>
          </button>
        </div>
      </label>
      {message && <p className="message">{message}</p>}
      <button className="submit" disabled={busy || !email || !password}>{up ? t('Create account', 'Załóż konto', 'Crear cuenta') : t('Sign in', 'Zaloguj się', 'Iniciar sesión')}</button>
      {github && (
        <>
          <GithubButton fail={setMessage} />
          <p className="switch">{t('Already have an account with an e-mail? Sign in to it first, then connect GitHub here.', 'Masz już konto na e-mail? Najpierw się na nie zaloguj, a potem połącz tu GitHuba.', '¿Ya tienes una cuenta con correo? Inicia sesión en ella primero y luego conecta GitHub aquí.')}</p>
        </>
      )}
      <p className="switch">
        {up ? t('Already have an account?', 'Masz już konto?', '¿Ya tienes cuenta?') : t('Need an account?', 'Potrzebujesz konta?', '¿Necesitas una cuenta?')}{' '}
        <button type="button" onClick={() => { setUp(!up); setMessage(''); }}>{up ? t('Sign in', 'Zaloguj się', 'Iniciar sesión') : t('Register', 'Zarejestruj się', 'Registrarse')}</button>
      </p>
    </form>
  );
}

/** Awatar konta: litera z e-maila, a bez konta stała pusta sylwetka. */
function Profile({ email, size }: { email: string | null; size: number }) {
  return (
    <span className={email ? 'face' : 'face guest'} style={{ width: size, height: size, fontSize: size * 0.42 }}>
      {email ? email.slice(0, 1).toUpperCase() : <svg viewBox="0 0 24 24"><circle cx="12" cy="9" r="4.2" /><path d="M3.5 21c.6-4.6 4.2-6.8 8.5-6.8s7.9 2.2 8.5 6.8z" /></svg>}
    </span>
  );
}

const userName = (email: string | null) => email?.split('@')[0] ?? t('Guest', 'Gość', 'Invitado');

/** Strona „Konto”: dane zalogowanego, a gościowi formularz logowania. */
function Account() {
  const r = remote.useRemote();
  const [shown, setShown] = useState(false);
  const state = { off: t('Off', 'Wyłączone', 'Desactivado'), connecting: t('Connecting…', 'Łączę…', 'Conectando…'), online: t('Online. Open koordo.dev/remote and sign in with this account.', 'Połączono. Otwórz koordo.dev/remote i zaloguj się tym kontem.', 'En línea. Abre koordo.dev/remote e inicia sesión con esta cuenta.'), error: `${t('Error', 'Błąd', 'Error')}: ${r.error}` }[r.state];
  return (
    <>
      <div className="profile">
        <Profile email={r.email} size={72} />
        <div>
          <b>{userName(r.email)}</b>
          <small>{r.email ? t('Signed in', 'Zalogowano', 'Sesión iniciada') : t('Not signed in', 'Niezalogowany', 'Sin sesión iniciada')}</small>
        </div>
      </div>
      {r.email ? (
        <>
          <h4>{t('Account details', 'Informacje o koncie', 'Datos de la cuenta')}</h4>
          <div className="row">
            <div>
              <b>{t('E-mail address', 'Adres e-mail', 'Correo electrónico')}</b>
              <small>{shown ? r.email : r.email.replace(/^[^@]+/, '••••••••')}</small>
            </div>
            <button className="act" onClick={() => setShown(!shown)}>
              {shown ? t('Hide', 'Ukryj', 'Ocultar') : t('Show', 'Pokaż', 'Mostrar')}
            </button>
          </div>
          <GithubRow />
          <label className="row mcp">
            <div>
              <b>{t('Let my browser work on this computer', 'Moja przeglądarka może pracować na tym komputerze', 'Permitir que mi navegador trabaje en este equipo')}</b>
              <small>{state}</small>
            </div>
            <input type="checkbox" role="switch" checked={r.share} onChange={(e) => remote.setShare(e.target.checked)} />
          </label>
          <div className="row">
            <div />
            <button className="act" onClick={() => void remote.signOut()}>
              {t('Sign out', 'Wyloguj', 'Cerrar sesión')}
            </button>
          </div>
        </>
      ) : r.config ? (
        <div className="guest-login">
          <RemoteWork />
        </div>
      ) : (
        <p className="note">{t('Signing in is not set up in this build.', 'Logowanie nie jest skonfigurowane w tej wersji.', 'El inicio de sesión no está configurado en esta versión.')}</p>
      )}
    </>
  );
}

/** Strona „Wygląd”. */
function Appearance() {
  const [picked, setPicked] = useState<Theme>(theme);
  const names: Record<Theme, string> = { dark: t('Dark', 'Ciemny', 'Oscuro'), plum: t('Plum', 'Śliwkowy', 'Ciruela'), light: t('Light', 'Jasny', 'Claro') };
  return (
    <div className="row lang">
      <div>
        <b>{t('Theme', 'Motyw', 'Tema')}</b>
        <small>{t('Colors of the window.', 'Kolory okna.', 'Colores de la ventana.')}</small>
      </div>
      <Pick label={t('Theme', 'Motyw', 'Tema')} value={picked} set={(id) => (setTheme(id), setPicked(id))} options={Object.entries(names) as [Theme, string][]} />
    </div>
  );
}

/** Strona „Powiadomienia”. */
function Alerts() {
  const [on, setOn] = useState(notifyOn);
  const [sound, setSoundState] = useState(soundOn);
  const [picked, setPicked] = useState<Tone>(tone);
  const names: Record<Tone, string> = { glass: t('Glass', 'Szkło', 'Cristal'), steps: t('Steps', 'Schodki', 'Pasos'), knock: t('Knock', 'Pukanie', 'Toque'), soft: t('Soft', 'Łagodny', 'Suave') };
  return (
    <>
      <label className="row mcp">
        <div>
          <b>{t('Notifications', 'Powiadomienia', 'Notificaciones')}</b>
          <small>{t('When a project waits for you or the work is finished.', 'Gdy projekt czeka na Ciebie albo praca się skończyła.', 'Cuando un proyecto te espera o el trabajo ha terminado.')}</small>
        </div>
        <input type="checkbox" role="switch" checked={on} onChange={(e) => (setNotify(e.target.checked), setOn(e.target.checked))} />
      </label>
      <label className="row mcp">
        <div>
          <b>{t('Sound', 'Dźwięk', 'Sonido')}</b>
          <small>{t('Played with a notification.', 'Gra razem z powiadomieniem.', 'Suena junto con la notificación.')}</small>
        </div>
        <input type="checkbox" role="switch" disabled={!on} checked={sound} onChange={(e) => (setSound(e.target.checked), setSoundState(e.target.checked))} />
      </label>
      <div className="row lang">
        <div>
          <b>{t('Which sound', 'Jaki dźwięk', 'Qué sonido')}</b>
          <small>{t('Pick one to hear it.', 'Wybierz, żeby usłyszeć.', 'Elige uno para escucharlo.')}</small>
        </div>
        <Pick label={t('Which sound', 'Jaki dźwięk', 'Qué sonido')} disabled={!on || !sound} value={picked} set={(id) => (setTone(id), setPicked(id), chime())} options={(Object.keys(TONES) as Tone[]).map((id) => [id, names[id]])} />
      </div>
    </>
  );
}

/** Zamykamy cały panel do czasu wykrycia kolejnej aktualizacji. */
const CLOSED = 'koordo.closedUpdates';

function updateHint(restart: boolean) {
  return restart
    ? t('Only the Koordo restart needs to wait.', 'Tylko restart Koordo wymaga zakończenia pracy.', 'Solo el reinicio de Koordo debe esperar.')
    : t('Agents will use the new version on their next task.', 'Agenci użyją nowej wersji od następnego zadania.', 'Los agentes usarán la nueva versión en su próxima tarea.');
}

/** Jeden panel w prawym górnym rogu: po wierszu na Koordo i na każdego agenta z nowszą wersją. */
export function UpdateToasts({ busy, clis, updating, waiting, updateCli }: { busy: boolean; clis?: Cli[]; updating: Tool[]; waiting: Tool[]; updateCli: (tool: Tool) => Promise<void> }) {
  const [app, setApp] = useState<Update>();
  const [closed, setClosed] = useState<string[]>(() => JSON.parse(localStorage.getItem(CLOSED) ?? '[]'));
  const [done, setDone] = useState<Tool[]>([]);
  const [working, setWorking] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [restart, setRestart] = useState(false);
  useEffect(() => {
    const check = () => invoke<Update>('update_check').then(setApp).catch((e) => console.error(e));
    void check();
    const timer = setInterval(check, 3_600_000);
    return () => clearInterval(timer);
  }, []);

  const release = app?.news[0]?.startsWith('Koordo ') ? app.news[0].slice(7) : undefined;
  const rows = visibleUpdates([
    ...(app?.news.length
      ? [{
          tool: undefined,
          key: `koordo@${app.news[0]}`,
          name: 'Koordo',
          icon: <img src={logo} width={32} height={32} alt="" />,
          from: app.current,
          to: release,
          // z kodu nie ma numeru wersji, są za to nowe commity
          note: `${t('New changes', 'Nowe zmiany', 'Cambios nuevos')}: ${app.news.length}`,
          done: false,
          button: t('Update', 'Zaktualizuj', 'Actualizar'),
          apply: () => invoke('update_apply').then(() => setApp(undefined)),
        }]
      : []),
    ...(clis ?? [])
      .filter((c) => c.newer || done.includes(c.tool))
      .map((c) => ({
        tool: c.tool,
        key: `${c.tool}@${c.newer ?? c.current}`,
        name: TITLES[c.tool],
        icon: <Avatar name={TITLES[c.tool]} color="" tool={c.tool} size={32} />,
        from: c.current,
        to: c.newer ?? undefined,
        note: '',
        done: !c.newer,
        button: t('Update', 'Zaktualizuj', 'Actualizar'),
        apply: () =>
          updateCli(c.tool).then(() => {
            setDone((list) => [...list, c.tool]);
            setTimeout(() => setDone((list) => list.filter((d) => d !== c.tool)), 4000);
          }),
      })),
  ], closed);
  // Po aktualizacji jednego agenta pozostałe wiersze mają zostać aż do zamknięcia.
  const reopened = rows.length > 0 && closed.length > 0;
  useEffect(() => {
    if (reopened) {
      localStorage.removeItem(CLOSED);
      setClosed([]);
    }
  }, [reopened]);
  type Row = (typeof rows)[number];
  const run = ({ key, tool, apply }: Row) => {
    // agenci mają własną kolejkę, `working` blokuje tylko aktualizacja samego Koordo
    if (!tool) setWorking(key);
    setErrors(({ [key]: _, ...rest }) => rest);
    return apply()
      .then(() => true, (e) => (setErrors((all) => ({ ...all, [key]: String(e) })), false))
      .finally(() => !tool && setWorking(''));
  };
  useEffect(() => {
    if (!restart || updating.length) return;
    setRestart(false);
    const koordo = rows.find((row) => !row.tool);
    if (koordo && !busy) void run(koordo);
  }, [restart, updating.length]);
  if (!rows.length) return null;
  const close = () => {
    const keys = rows.map((row) => row.key);
    localStorage.setItem(CLOSED, JSON.stringify(keys));
    setClosed(keys);
    setDone([]);
  };

  const now = (row: Row) => (row.tool ? updating.includes(row.tool) && !waiting.includes(row.tool) : working === row.key);
  const waits = (row: Row) => !!row.tool && waiting.includes(row.tool);
  const left = rows.filter((row) => !row.done);
  const idle = left.filter((row) => (row.tool ? !updating.includes(row.tool) : !busy));
  // Koordo na końcu, bo jego restart przerwałby instalacje; po błędzie agenta zostaje, żeby błąd nie zniknął
  const all = async () => {
    const ok = await Promise.all(left.filter((row) => row.tool).map(run));
    if (left.some((row) => !row.tool) && ok.every(Boolean)) setRestart(true);
  };
  return (
    <div className="toasts" role="status">
      <header>
        {t('Updates', 'Aktualizacje', 'Actualizaciones')}
        {!working && !updating.length && (
          <button className="x" aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
            <svg viewBox="0 0 24 24">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        )}
      </header>
      {busy && <p>{updateHint(!!app?.news.length)}</p>}
      {rows.map((row) => (
        <div className={now(row) ? 'update working' : 'update'} key={row.key}>
          {row.icon}
          <div>
            <b>{row.name}</b>
            <small>
              {row.done ? (
                row.from
              ) : now(row) ? (
                t('Updating…', 'Aktualizuję…', 'Actualizando…')
              ) : waits(row) ? (
                t('Waiting in line', 'Czeka w kolejce', 'En cola')
              ) : row.to ? (
                <>
                  {row.from} → <strong>{row.to}</strong>
                </>
              ) : (
                row.note
              )}
            </small>
          </div>
          {row.done ? (
            <span className="ok">✓ {t('Done', 'Gotowe', 'Hecho')}</span>
          ) : (
            <button className="go" disabled={!!working || now(row) || waits(row) || (!row.tool && (busy || updating.length > 0))} onClick={() => run(row)}>
              {errors[row.key] ? t('Try again', 'Ponów', 'Reintentar') : row.button}
            </button>
          )}
          {errors[row.key] && <em>{errors[row.key]}</em>}
        </div>
      ))}
      {left.length > 1 && (
        <footer>
          <button disabled={!!working || !idle.some((row) => row.tool)} onClick={() => void all()}>
            {idle.some((row) => row.tool) ? updateAllLabel(idle.length) : t('Updating…', 'Aktualizuję…', 'Actualizando…')}
          </button>
        </footer>
      )}
    </div>
  );
}

/** `busy`: ktoś pracuje, więc przeładowanie albo restart zgubiłyby tę pracę. */
export function Settings({ project, start, busy, accounts, recheckAgent, clis, checkClis, updating, waiting, updateCli, close }: { project?: Project; start: 'account' | 'general' | 'opencode'; busy: boolean; accounts: Accounts; recheckAgent: (tool: Tool) => Promise<unknown>; clis?: Cli[]; updating: Tool[]; waiting: Tool[]; checkClis: () => Promise<void>; updateCli: (tool: Tool) => Promise<void>; close: () => void }) {
  const [update, setUpdate] = useState<Update>();
  const [status, setStatus] = useState('');
  const [working, setWorking] = useState(false);
  const [format, setFormat] = useState<HourFormat>(hourFormat);
  const usage = useUsage(0);
  // postęp widać w wierszu tego, co się aktualizuje
  const [done, setDone] = useState<Tool[]>([]);
  const [failed, setFailed] = useState<Partial<Record<Tool, string>>>({});
  const [checking, setChecking] = useState(false);
  const recheck = () => {
    setWorking(true);
    setChecking(true);
    setStatus('');
    checkClis()
      .catch((error) => setStatus(String(error)))
      .finally(() => (setWorking(false), setChecking(false)));
  };
  const updateAgent = (tool: Tool) => {
    setFailed((all) => ({ ...all, [tool]: undefined }));
    updateCli(tool)
      .then(() => setDone((list) => [...list, tool]))
      .catch((error) => setFailed((all) => ({ ...all, [tool]: String(error) })));
  };
  const [page, setPage] = useState<'account' | 'general' | 'agents' | 'theme' | 'alerts' | 'spending' | 'updates' | 'report'>(web ? 'general' : start === 'opencode' ? 'agents' : start);
  const { email } = remote.useRemote();

  const run = (message: string, action: () => Promise<void>) => {
    setWorking(true);
    setStatus(message);
    action()
      .catch((error) => setStatus(String(error)))
      .finally(() => setWorking(false));
  };
  const check = (includeAgents = false) =>
    run(t('Checking…', 'Sprawdzam…', 'Comprobando…'), async () => {
      const [found] = await Promise.all([invoke<Update>('update_check'), includeAgents && checkClis()]);
      setUpdate(found);
      setStatus(found.news.length ? '' : t('Koordo is up to date.', 'Koordo jest aktualne.', 'Koordo está actualizado.'));
    });
  const apply = () =>
    run(t('Downloading…', 'Pobieram…', 'Descargando…'), async () => {
      // w trybie dev program sam przeładuje zmienione pliki; zwykły zamknie się i przebuduje
      await invoke('update_apply');
      setUpdate(undefined);
      setStatus(t('Downloaded.', 'Pobrane.', 'Descargado.'));
    });
  useEffect(check, []);

  const pages = [
    ['account', t('Account', 'Konto', 'Cuenta'), <><circle cx="12" cy="8" r="4" /><path d="M4 21c.7-4.4 4-6.5 8-6.5s7.3 2.1 8 6.5" /></>],
    ['general', t('Language & time', 'Język i czas', 'Idioma y hora'), <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" /></>],
    ['agents', t('Agents', 'Agenci', 'Agentes'), <><rect x="5" y="8" width="14" height="11" rx="3" /><path d="M12 8V4M9 13v1m6-1v1" /></>],
    ['theme', t('Appearance', 'Wygląd', 'Apariencia'), <><circle cx="12" cy="12" r="9" /><path d="M12 3a9 9 0 0 1 0 18z" /></>],
    ['alerts', t('Notifications', 'Powiadomienia', 'Notificaciones'), <path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15zM10 21h4" />],
    ['spending', t('Usage and cost', 'Zużycie i koszt', 'Uso y coste'), <path d="M4 20h16M7 16v-5m5 5V5m5 11V9" />],
    ['updates', t('Updates', 'Aktualizacje', 'Actualizaciones'), <path d="M12 4v11m-5-5 5 5 5-5M5 20h14" />],
    ['report', t('Report a problem', 'Zgłoś problem', 'Informar de un problema'), <path d="M12 8v5m0 3v.5M12 3l9.5 17h-19z" />],
  ] as const;
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="window prefs" role="dialog" aria-label={t('Settings', 'Ustawienia', 'Ajustes')} onKeyDown={(e) => e.key === 'Escape' && close()}>
        <nav>
          {!web && <button className="me" onClick={() => setPage('account')}>
            <Profile email={email} size={44} />
            <span>
              <b>{userName(email)}</b>
              <small>{email ? t('My account', 'Moje konto', 'Mi cuenta') : t('Sign in', 'Zaloguj się', 'Iniciar sesión')}</small>
            </span>
          </button>}
          <h3>{t('Settings', 'Ustawienia', 'Ajustes')}</h3>
          {pages.filter(([id]) => !web || (id !== 'account' && id !== 'agents' && id !== 'spending' && id !== 'report')).map(([id, label, icon]) => (
            <button key={id} className={id === page ? 'on' : ''} onClick={() => setPage(id)}>
              <svg viewBox="0 0 24 24">{icon}</svg>
              {label}
            </button>
          ))}
        </nav>
        <div className="page">
          <header>
            <span>{pages.find(([id]) => id === page)![1]}</span>
            <button className="x" autoFocus aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              <svg viewBox="0 0 24 24">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </header>
          <div className="scroll">
            <div className="inner">
              {page === 'account' && <Account />}
              {page === 'general' && (
                <>
                <div className="row lang">
                  <div>
                    <b>{t('Language', 'Język', 'Idioma')}</b>
                    <small>{t('Language of the app and of the messages it writes.', 'Język aplikacji i komunikatów, które pisze.', 'Idioma de la app y de los mensajes que escribe.')}</small>
                  </div>
                  <details className="lang-select">
                    <summary aria-label={t('Choose language', 'Wybierz język', 'Elegir idioma')}>
                      <LangFlag id={lang} />
                      <span>{LANG_NAMES[lang]}</span>
                      <span className="arrow">▾</span>
                    </summary>
                    <div className="options">
                      {LANGS.map((id) => (
                        <button key={id} type="button" disabled={(busy || updating.length > 0) && id !== lang} onClick={() => id !== lang && (web ? void act('lang', id) : switchLang(id))}>
                          <span className="checkmark">{id === lang && '✓'}</span>
                          <LangFlag id={id} />
                          <span>{LANG_NAMES[id]}</span>
                        </button>
                      ))}
                    </div>
                  </details>
                </div>
                <div className="row lang">
                  <div>
                    <b>{t('Time format', 'Format czasu', 'Formato de hora')}</b>
                    <small>{t('How times are shown in messages.', 'Jak pokazywać godziny w wiadomościach.', 'Cómo se muestran las horas en los mensajes.')}</small>
                  </div>
                  <Pick
                    label={t('Time format', 'Format czasu', 'Formato de hora')}
                    value={format}
                    set={(id) => {
                      setHourFormat(id);
                      setFormat(id);
                    }}
                    options={[['auto', t('Automatic', 'Automatyczny', 'Automático')], ['12', '12 h'], ['24', '24 h']]}
                  />
                </div>
                </>
              )}
              {page === 'agents' && <Agents accounts={accounts} clis={clis} recheck={recheckAgent} open={start === 'opencode' ? 'opencode' : undefined} />}
              {page === 'theme' && <Appearance />}
              {page === 'alerts' && <Alerts />}
              {page === 'spending' && <Spending />}
              {page === 'report' && <Report project={project} version={update?.current} />}
              {page === 'updates' && (
                <>
                  <div className="row">
                    <div>
                      <b>{t('Version', 'Wersja', 'Versión')}</b>
                      <small>{update?.current ?? '…'}</small>
                    </div>
                    {update?.news.length ? (
                      <button className="act primary" disabled={busy || updating.length > 0 || working} onClick={apply}>
                        {t('Update and restart', 'Zaktualizuj i uruchom ponownie', 'Actualizar y reiniciar')}
                      </button>
                    ) : (
                      <button className="act" disabled={working || updating.length > 0} onClick={() => check(true)}>
                        {t('Check for updates', 'Sprawdź aktualizacje', 'Buscar actualizaciones')}
                      </button>
                    )}
                  </div>
                  <div className="row">
                    <div>
                      <b>{t('What’s new', 'Co nowego', 'Novedades')}</b>
                      <small>{t('Changes in the latest release', 'Zmiany w najnowszym wydaniu', 'Cambios de la última versión')}</small>
                    </div>
                    <button className="act" onClick={() => window.dispatchEvent(new Event('whats-new'))}>
                      {t('Show', 'Pokaż', 'Mostrar')}
                    </button>
                  </div>
                  {status && <p className="note">{status}</p>}
                  {busy && <p className="note">{updateHint(!!update?.news.length)}</p>}
                  <h4 className="with-icon">
                    {t('Agents', 'Agenci', 'Agentes')}
                    {clis && (
                      <button className={checking ? 'reload spin' : 'reload'} disabled={working || updating.length > 0} title={t('Check agents again', 'Sprawdź agentów ponownie', 'Comprobar agentes de nuevo')} aria-label={t('Check agents again', 'Sprawdź agentów ponownie', 'Comprobar agentes de nuevo')} onClick={recheck}>
                        <svg viewBox="0 0 24 24">
                          <path d="M20 11a8 8 0 1 0-2.3 6.3M20 4v7h-7" />
                        </svg>
                      </button>
                    )}
                  </h4>
                  {!clis && <p className="note">{t('Checking…', 'Sprawdzam…', 'Comprobando…')}</p>}
                  {clis?.map((c) => (
                    <div className={updating.includes(c.tool) && !waiting.includes(c.tool) ? 'row agent working' : 'row agent'} key={c.tool}>
                      <Avatar name={TITLES[c.tool]} color="" tool={c.tool} size={32} />
                      <div>
                        <b>{TITLES[c.tool]}</b>
                        <small>{waiting.includes(c.tool) ? t('Waiting in line', 'Czeka w kolejce', 'En cola') : updating.includes(c.tool) ? t('Updating… this can take a minute', 'Aktualizuję… to może potrwać minutę', 'Actualizando… puede tardar un minuto') : c.newer ? `${c.current} → ${c.newer}` : c.current}</small>
                        {failed[c.tool] && <em>{failed[c.tool]}</em>}
                      </div>
                      <div className="limits">
                        <AgentLimits tool={c.tool} usage={usage} />
                      </div>
                      {!web && <LimitSwitch tool={c.tool} />}
                      {updating.includes(c.tool) && !waiting.includes(c.tool) ? (
                        <span className="dots"><i /><i /><i /></span>
                      ) : c.newer ? (
                        <button className="act primary" disabled={updating.includes(c.tool) || working} onClick={() => updateAgent(c.tool)}>
                          {failed[c.tool] ? t('Try again', 'Ponów', 'Reintentar') : t('Update', 'Zaktualizuj', 'Actualizar')}
                        </button>
                      ) : (
                        done.includes(c.tool) && <span className="ok">✓ {t('Done', 'Gotowe', 'Hecho')}</span>
                      )}
                    </div>
                  ))}
                  {update && update.news.length > 0 && (
                    <>
                      <h4>{t('What is new', 'Co nowego', 'Novedades')}</h4>
                      <ul>
                        {update.news.map((subject, i) => (
                          <li key={i}>{subject}</li>
                        ))}
                      </ul>
                    </>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
