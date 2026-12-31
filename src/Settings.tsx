import { Appearance } from './Appearance.tsx';
import { TesterSettings } from './TesterSettings.tsx';
// Ustawienia programu: język i aktualizacja z GitHuba.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { Agents } from './Agents.tsx';
import { Avatar } from './Chat.tsx';
import { AgentLimits, LimitSwitch, useUsage } from './Usage.tsx';
import { Pick, Spending } from './Spending.tsx';
import { Report } from './Report.tsx';
import { LANGS, lang, switchLang, t, type Lang } from './i18n.ts';
import { Layer, useLayer } from './layers.ts';
import { Modal } from './Modal.tsx';
import { chime, notifyOn, setNotify, setSound, setTone, soundOn, tone, TONES, type Tone } from './alerts.ts';
import logo from './logos/logo.png';
import * as remote from './remote.ts';
import { providers, type Provider } from './accountLogin.ts';
import githubMark from './logos/github.svg';
import googleMark from './logos/google.svg';
import gitlabMark from './logos/gitlab.svg';
import discordMark from './logos/discord.svg';
import { Friends, unread } from './Friends.tsx';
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

const MARKS: Record<Provider, string> = { github: githubMark, google: googleMark, gitlab: gitlabMark, discord: discordMark };
const PROVIDERS = Object.keys(providers) as Provider[];

/** Formularz logowania na konto Supabase, na stronie „Konto” w ustawieniach. */
function RemoteWork() {
  const [available, setAvailable] = useState<Record<Provider, boolean> | null>();
  const [pending, setPending] = useState<AbortController>();
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => {
    const request = new AbortController();
    void remote.availableProviders(request.signal).then(setAvailable, () => {
      if (!request.signal.aborted) setAvailable(null);
    });
    return () => request.abort();
  }, []);
  useEffect(() => () => pending?.abort(), [pending]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [up, setUp] = useState(false);
  const [show, setShow] = useState(false);
  const go = (action: () => Promise<string | void>) => {
    if (busy) return;
    setBusy(true);
    setConfirmed(false);
    setMessage('');
    action()
      .then((text) => { if (text) { setConfirmed(true); setMessage(text); setPassword(''); } })
      .catch((error) => setMessage(String(error.message ?? error)))
      .finally(() => setBusy(false));
  };
  const social = (provider: Provider) => go(async () => {
    const request = new AbortController();
    setPending(request);
    try {
      await remote.socialSignIn(provider, request.signal);
    } catch (error) {
      if (!request.signal.aborted) throw error;
    } finally {
      setPending(undefined);
    }
  });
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
      <h2>{up ? t('Create an account', 'Załóż konto', 'Crea una cuenta') : t('Log in to Koordo', 'Zaloguj się do Koordo', 'Inicia sesión en Koordo')}</h2>
      {up && <p className="sub">{t('You need an account for remote access. The app works without one.', 'Konto przyda się do zdalnego dostępu. Sama aplikacja działa bez niego.', 'La cuenta sirve para el acceso remoto. La app funciona sin ella.')}</p>}
      <div className="providers">
        {PROVIDERS.map((provider) => (
          <button key={provider} type="button" className={provider} disabled={busy || !available?.[provider]} onClick={() => social(provider)}>
            <i className="mark" style={{ maskImage: `url("${MARKS[provider]}")` }} />
            {t('Continue with', 'Kontynuuj przez', 'Continuar con')} {providers[provider]}
          </button>
        ))}
      </div>
      {pending ? <p className="switch" role="status">
        {t('Finish signing in in your browser.', 'Dokończ logowanie w przeglądarce.', 'Completa el inicio de sesión en tu navegador.')}{' '}
        <button type="button" onClick={() => pending.abort()}>{t('Cancel', 'Anuluj', 'Cancelar')}</button>
      </p> : available !== undefined && (!available || PROVIDERS.some((p) => !available[p])) && (
        <p className="provider-note">{available ? t('Currently unavailable', 'Obecnie niedostępne', 'No disponible') + ' · ' + PROVIDERS.filter(p => !available[p]).map(p => providers[p]).join(', ') : t('Could not check sign-in options.', 'Nie udało się sprawdzić metod logowania.', 'No se pudieron comprobar las opciones de acceso.')}</p>
      )}
      <div className="login-divider">{t('or', 'lub', 'o')}</div>
      <label>
        <input type="email" autoComplete="email" required placeholder=" " value={email} onChange={(e) => { setEmail(e.target.value); setMessage(''); }} />
        <span>E-mail</span>
      </label>
      <div className="secret">
        <label>
          <input type={show ? 'text' : 'password'} autoComplete={up ? 'new-password' : 'current-password'} required placeholder=" " value={password} onChange={(e) => setPassword(e.target.value)} />
          <span>{t('Password', 'Hasło', 'Contraseña')}</span>
        </label>
        <button type="button" aria-label={show ? t('Hide password', 'Ukryj hasło', 'Ocultar contraseña') : t('Show password', 'Pokaż hasło', 'Mostrar contraseña')} onClick={() => setShow(!show)}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
            <circle cx="12" cy="12" r="3" />
            {show && <path d="M3 3l18 18" />}
          </svg>
        </button>
      </div>
      {!up && <button type="button" className="forgot" onClick={() => void invoke('open_url', { url: `https://koordo.dev${lang === 'en' ? '' : '/' + lang}/forgot-password` }).catch(() => {})}>{t('Forgot password?', 'Nie pamiętasz hasła?', '¿Olvidaste la contraseña?')}</button>}
      {message && <p className={confirmed ? 'login-note success' : 'login-note'} role="status">{message}</p>}
      <button className="submit" disabled={busy || !email || !password}>{up ? t('Create account', 'Załóż konto', 'Crear cuenta') : t('Sign in', 'Zaloguj się', 'Iniciar sesión')}</button>
      <p className="switch">
        {up ? t('Already have an account?', 'Masz już konto?', '¿Ya tienes cuenta?') : t('New here?', 'Nowy tutaj?', '¿Eres nuevo?')}{' '}
        <button type="button" disabled={busy} onClick={() => { setUp(!up); setMessage(''); }}>{up ? t('Sign in', 'Zaloguj się', 'Iniciar sesión') : t('Sign up', 'Załóż konto', 'Crear cuenta')}</button>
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
      {(r.email || !r.config) && <div className="profile">
        <Profile email={r.email} size={72} />
        <div>
          <b>{userName(r.email)}</b>
          <small>{r.email ? t('Signed in', 'Zalogowano', 'Sesión iniciada') : t('Not signed in', 'Niezalogowany', 'Sin sesión iniciada')}</small>
        </div>
      </div>}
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
          <TesterSettings />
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
            <button className={now(row) ? 'go spinning' : 'go'} aria-busy={now(row)} disabled={!!working || now(row) || waits(row) || (!row.tool && (busy || updating.length > 0))} onClick={() => run(row)}>
              {errors[row.key] ? t('Try again', 'Ponów', 'Reintentar') : row.button}
            </button>
          )}
          {errors[row.key] && <em>{errors[row.key]}</em>}
        </div>
      ))}
      {left.length > 1 && (
        <footer>
          <button className={idle.some((row) => row.tool) ? undefined : 'spinning'} disabled={!!working || !idle.some((row) => row.tool)} onClick={() => void all()}>
            {idle.some((row) => row.tool) ? updateAllLabel(idle.length) : t('Updating…', 'Aktualizuję…', 'Actualizando…')}
          </button>
        </footer>
      )}
    </div>
  );
}

/** `busy`: ktoś pracuje, więc przeładowanie albo restart zgubiłyby tę pracę. */
export function Settings({ project, start, busy, accounts, recheckAgent, clis, checkClis, updating, waiting, updateCli, close }: { project?: Project; start: 'account' | 'friends' | 'general' | 'opencode'; busy: boolean; accounts: Accounts; recheckAgent: (tool: Tool) => Promise<unknown>; clis?: Cli[]; updating: Tool[]; waiting: Tool[]; checkClis: () => Promise<void>; updateCli: (tool: Tool) => Promise<void>; close: () => void }) {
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
  const [page, setPage] = useState<'account' | 'friends' | 'general' | 'agents' | 'theme' | 'alerts' | 'spending' | 'updates' | 'report'>(web ? 'general' : start === 'opencode' ? 'agents' : start);
  const { email, friends } = remote.useRemote();
  // kliknięte powiadomienie o wiadomości zmienia stronę także w otwartych ustawieniach
  useEffect(() => { if (start === 'friends') setPage('friends'); }, [start]);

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

  useLayer(close);
  const [langs, setLangs] = useState(false);
  const pages = [
    ['account', t('Account', 'Konto', 'Cuenta'), <><circle cx="12" cy="8" r="4" /><path d="M4 21c.7-4.4 4-6.5 8-6.5s7.3 2.1 8 6.5" /></>],
    ['friends', t('Friends', 'Znajomi', 'Amigos'), <><circle cx="9" cy="8.5" r="3.5" /><path d="M2.5 20c.6-4 3.2-6 6.5-6s5.9 2 6.5 6M16 5.3a3.5 3.5 0 0 1 0 6.4M18.5 14.5c1.7.9 2.7 2.7 3 5.5" /></>],
    ['general', t('Language & time', 'Język i czas', 'Idioma y hora'), <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" /></>],
    ['agents', t('Agents', 'Agenci', 'Agentes'), <><rect x="5" y="8" width="14" height="11" rx="3" /><path d="M12 8V4M9 13v1m6-1v1" /></>],
    ['theme', t('Appearance', 'Wygląd', 'Apariencia'), <><circle cx="12" cy="12" r="9" /><path d="M12 3a9 9 0 0 1 0 18z" /></>],
    ['alerts', t('Notifications', 'Powiadomienia', 'Notificaciones'), <path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15zM10 21h4" />],
    ['spending', t('Usage and cost', 'Zużycie i koszt', 'Uso y coste'), <path d="M4 20h16M7 16v-5m5 5V5m5 11V9" />],
    ['updates', t('Updates', 'Aktualizacje', 'Actualizaciones'), <path d="M12 4v11m-5-5 5 5 5-5M5 20h14" />],
    ['report', t('Report a problem', 'Zgłoś problem', 'Informar de un problema'), <path d="M12 8v5m0 3v.5M12 3l9.5 17h-19z" />],
  ] as const;
  return (
    <Modal close={close}>
      <div className="window prefs" role="dialog" aria-modal="true" aria-label={t('Settings', 'Ustawienia', 'Ajustes')}>
        <nav>
          {!web && <button className="me" onClick={() => setPage('account')}>
            <Profile email={email} size={44} />
            <span>
              <b>{userName(email)}</b>
              <small>{email ? t('My account', 'Moje konto', 'Mi cuenta') : t('Sign in', 'Zaloguj się', 'Iniciar sesión')}</small>
            </span>
          </button>}
          <h3>{t('Settings', 'Ustawienia', 'Ajustes')}</h3>
          {pages.filter(([id]) => !web || (id !== 'account' && id !== 'friends' && id !== 'agents' && id !== 'spending' && id !== 'report')).map(([id, label, icon]) => (
            <button key={id} className={id === page ? 'on' : ''} onClick={() => setPage(id)}>
              <svg viewBox="0 0 24 24">{icon}</svg>
              {label}
              {id === 'friends' && unread(friends) > 0 && <i className="tally">{unread(friends) > 9 ? '9+' : unread(friends)}</i>}
            </button>
          ))}
        </nav>
        <div className="page">
          <header>
            <span>{pages.find(([id]) => id === page)![1]}</span>
            <button className="x" aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              <svg viewBox="0 0 24 24">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </header>
          <div className="scroll">
            <div className="inner">
              {page === 'account' && <Account />}
              {page === 'friends' && (email ? <Friends key={email} /> : (
                <div className="row">
                  <div>
                    <b>{t('Sign in to talk with friends', 'Zaloguj się, żeby pisać ze znajomymi', 'Inicia sesión para hablar con amigos')}</b>
                    <small>{t('Friends are linked to your Koordo account.', 'Znajomi są przypisani do Twojego konta Koordo.', 'Los amigos están vinculados a tu cuenta de Koordo.')}</small>
                  </div>
                  <button className="act" onClick={() => setPage('account')}>{t('Sign in', 'Zaloguj się', 'Iniciar sesión')}</button>
                </div>
              ))}
              {page === 'general' && (
                <>
                <div className="row lang">
                  <div>
                    <b>{t('Language', 'Język', 'Idioma')}</b>
                    <small>{t('Language of the app and of the messages it writes.', 'Język aplikacji i komunikatów, które pisze.', 'Idioma de la app y de los mensajes que escribe.')}</small>
                  </div>
                  <details className="lang-select" open={langs} onToggle={(e) => setLangs(e.currentTarget.open)}>
                    {langs && <Layer close={() => setLangs(false)} />}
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
              {page === 'agents' && <Agents busy={busy} accounts={accounts} clis={clis} recheck={recheckAgent} open={start === 'opencode' ? 'opencode' : undefined} />}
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
                      <button className={working && !checking ? 'act primary spinning' : 'act primary'} aria-busy={working && !checking} disabled={busy || updating.length > 0 || working} onClick={apply}>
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
                      {c.newer || updating.includes(c.tool) ? (
                        <button className={updating.includes(c.tool) && !waiting.includes(c.tool) ? 'act primary spinning' : 'act primary'} aria-busy={updating.includes(c.tool) && !waiting.includes(c.tool)} disabled={updating.includes(c.tool) || working} onClick={() => updateAgent(c.tool)}>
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
    </Modal>
  );
}
