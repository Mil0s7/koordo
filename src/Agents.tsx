// Strona „Agenci” w ustawieniach: pobieranie każdego agenta i logowanie do niego.
// Loguje się sam agent i on trzyma swoje klucze i tokeny tam, gdzie zawsze; Koordo ich nie zapisuje.
import { invoke } from './invoke.ts';
import { useEffect, useRef, useState } from 'react';
import { Avatar } from './Chat.tsx';
import { t } from './i18n.ts';
import { Download } from './Install.tsx';
import { Logins, type LoginList } from './Logins.tsx';
import { formAnswer, shownFields, signedOut, TITLES, type Accounts, type Cli, type Field, type FormValues, type Program, type Tool } from './state.ts';

type Agent = Exclude<Tool, 'ollama' | 'llamacpp'>;
const AGENTS: Agent[] = ['claude', 'codex', 'opencode', 'agy', 'qwen', 'cursor'];

type Work = 'install' | 'login' | 'add' | 'account';

export function Agents({ busy, accounts, clis, recheck, open }: { busy: boolean; accounts: Accounts; clis?: Cli[]; recheck: (tool: Tool) => Promise<unknown>; open?: Tool }) {
  const [plans, setPlans] = useState<Partial<Record<Program, string | null>>>({});
  const [work, setWork] = useState<Partial<Record<Agent, Work>>>({});
  const [logins, setLogins] = useState<Partial<Record<Agent, LoginList>>>({});
  const [errors, setErrors] = useState<Partial<Record<Agent, string>>>({});
  const [providers, setProviders] = useState(open === 'opencode');
  // ponowne kliknięcie zaczyna logowanie od nowa; wynik poprzedniego już się nie liczy
  const turn = useRef<Partial<Record<Agent, number>>>({});
  useEffect(() => {
    for (const program of AGENTS) void invoke<string | null>('install_plan', { program }).then((plan) => setPlans((all) => ({ ...all, [program]: plan })), () => {});
  }, []);

  // e-maile zostają w tym oknie: `accounts` trafia też do podglądu na telefonie
  const readLogins = (tool: Agent) => invoke<LoginList>('agent_accounts', { tool }).then((list) => setLogins((all) => ({ ...all, [tool]: list })));
  useEffect(() => {
    for (const tool of AGENTS) if (accounts[tool]) void readLogins(tool).catch((error) => console.error(error));
  }, [accounts]);

  const go = (tool: Agent, kind: Work, action: () => Promise<unknown>) => {
    const mine = (turn.current[tool] = (turn.current[tool] ?? 0) + 1);
    setWork((w) => ({ ...w, [tool]: kind }));
    setErrors((e) => ({ ...e, [tool]: undefined }));
    void action()
      .catch((error) => mine === turn.current[tool] && setErrors((e) => ({ ...e, [tool]: String(error) })))
      .then(() => recheck(tool))
      .catch((error) => console.error(error))
      .finally(() => mine === turn.current[tool] && setWork((w) => ({ ...w, [tool]: undefined })));
  };

  return (
    <>
      <p className="note">
        {t('Each agent signs in by itself and keeps its keys in its own files. Koordo does not store them.', 'Każdy agent loguje się sam i trzyma klucze we własnych plikach. Koordo ich nie przechowuje.', 'Cada agente inicia sesión por sí mismo y guarda sus claves en sus propios archivos. Koordo no las almacena.')}
      </p>
      {AGENTS.map((tool) => {
        const account = accounts[tool];
        const state = work[tool];
        const missing = !!account?.missing && !account.loggedIn;
        const list = logins[tool];
        const several = !!list?.logins.some((l) => l.slot > 1);
        const version = clis?.find((c) => c.tool === tool)?.current;
        const status = !account
          ? t('Checking…', 'Sprawdzam…', 'Comprobando…')
          : state === 'install'
            ? t('Installing… this can take a few minutes', 'Instaluję… to może potrwać kilka minut', 'Instalando… puede tardar unos minutos')
            : state === 'login'
              ? tool === 'qwen'
                ? t('Finish signing in in the terminal window, then close it.', 'Dokończ logowanie w oknie terminala, a potem je zamknij.', 'Termina de iniciar sesión en la ventana del terminal y ciérrala.')
                : t('Finish signing in in your browser…', 'Dokończ logowanie w przeglądarce…', 'Termina de iniciar sesión en el navegador…')
              : state === 'add'
                ? t('Choose the other account in your browser…', 'Wybierz inne konto w przeglądarce…', 'Elige la otra cuenta en el navegador…')
              : state === 'account'
                ? t('Updating accounts…', 'Zmieniam konto…', 'Actualizando cuentas…')
              : missing
                ? t('Not installed', 'Niezainstalowany', 'No instalado')
                : [version, signedOut(tool, account) ? t('not signed in', 'niezalogowany', 'sin sesión') : tool === 'opencode' && account.models.every((m) => m.id.startsWith('opencode/')) ? t('ready', 'gotowy', 'listo') : t('signed in', 'zalogowany', 'sesión iniciada'), account.loggedIn && !several && list?.logins.find((l) => l.active)?.email].filter(Boolean).join(' · ');
        return (
          <div className={state ? 'row agent working' : 'row agent'} key={tool}>
            <Avatar name={TITLES[tool]} color="" tool={tool} size={32} />
            <div>
              <b>{TITLES[tool]}</b>
              <small>{status}</small>
              {errors[tool] && <em>{errors[tool]}</em>}
            </div>
            {!account ? null : missing || state === 'install' ? (
              plans[tool] ? (
                <button className={state === 'install' ? 'act primary spinning' : 'act primary'} aria-busy={state === 'install'} disabled={state === 'install'} title={plans[tool]!} onClick={() => go(tool, 'install', () => invoke('install_program', { program: tool }))}>
                  {errors[tool] ? t('Try again', 'Ponów', 'Reintentar') : t('Install', 'Zainstaluj', 'Instalar')}
                </button>
              ) : tool in plans && <Download program={tool} />
            ) : tool === 'opencode' ? (
              // darmowe modele OpenCode działają bez konta, więc dostawcę można dodać zawsze
              <button className="act" aria-expanded={providers} onClick={() => setProviders(!providers)}>
                {providers ? t('Close', 'Zamknij', 'Cerrar') : t('Sign in', 'Zaloguj się', 'Iniciar sesión')}
              </button>
            ) : signedOut(tool, account) ? (
              <button className="act primary" onClick={() => go(tool, 'login', () => invoke('agent_login', { tool }))}>
                {state === 'login' ? t('Open again', 'Otwórz ponownie', 'Abrir de nuevo') : t('Sign in', 'Zaloguj się', 'Iniciar sesión')}
              </button>
            ) : (
              <>
                {list && list.max > 1 && list.logins.length < list.max && (
                  <button className="act" disabled={state === 'account'} onClick={() => go(tool, 'add', () => invoke('agent_account_add', { tool }))}>
                    {state === 'add' ? t('Open again', 'Otwórz ponownie', 'Abrir de nuevo') : t('Add account', 'Dodaj konto', 'Añadir cuenta')}
                  </button>
                )}
                <span className="ok">✓</span>
              </>
            )}
            {list && several && !missing && (
              <Logins tool={tool} list={list} disabled={!!state} busy={busy}
                choose={(slot) => go(tool, 'account', () => invoke('agent_account_use', { tool, slot }).then(() => readLogins(tool)))}
                remove={(slot) => go(tool, 'account', () => invoke('agent_account_remove', { tool, slot }).then(() => readLogins(tool)))} />
            )}
            {tool === 'opencode' && providers && account && !missing && <Providers done={() => void recheck('opencode')} />}
          </div>
        );
      })}
    </>
  );
}

type Method = { type: 'oauth' | 'key'; id?: string; label?: string; form?: Field[] };
type Provider = { id: string; name: string; methods: Method[]; connected: boolean };
type Attempt = { attemptID: string; url: string; instructions: string; mode: 'auto' | 'code'; paste?: boolean };

// najczęstsi dostawcy na początku; reszta alfabetycznie, tak jak podaje ją OpenCode
const FIRST = ['opencode', 'opencode-go', 'openai', 'github-copilot', 'anthropic', 'google', 'openrouter', 'xai'];

/** „Transport error” z OpenCode znaczy, że nie dodzwonił się do serwera dostawcy. */
const explain = (error: unknown) =>
  /transport error/i.test(String(error))
    ? t('No connection to the provider. Check your internet and try again. Your saved sign-in is still there.', 'Brak połączenia z dostawcą. Sprawdź internet i spróbuj ponownie. Zapisane logowanie nie zniknęło.', 'Sin conexión con el proveedor. Comprueba internet e inténtalo de nuevo. Tu sesión guardada sigue ahí.')
    : String(error);

/** Wybór dostawcy OpenCode; pod spodem działa serwer samego OpenCode i to on zapisuje poświadczenia. */
function Providers({ done }: { done: () => void }) {
  const [list, setList] = useState<Provider[]>();
  const [chosen, setChosen] = useState('opencode');
  const [method, setMethod] = useState(0);
  const [values, setValues] = useState<FormValues>({});
  const [secret, setSecret] = useState('');
  const [attempt, setAttempt] = useState<Attempt>();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const live = useRef<{ provider: string; attempt: string } | undefined>(undefined);
  const read = () => invoke<Provider[]>('opencode_providers').then(setList);

  useEffect(() => {
    read().catch((error) => setMessage(explain(error)));
    return () => {
      live.current = undefined;
      void invoke('opencode_close');
    };
  }, []);

  const drop = () => {
    const old = live.current;
    live.current = undefined;
    setAttempt(undefined);
    setBusy(false);
    // przerwana próba trzymałaby port, na który wraca przeglądarka
    return old ? invoke('opencode_oauth_cancel', old).catch(() => {}) : Promise.resolve();
  };
  const reset = () => {
    void drop();
    setValues({});
    setSecret('');
    setCode('');
    setMessage('');
  };

  const provider = list?.find((p) => p.id === chosen);
  // pól, których nie umiemy pokazać, nie zgadujemy; zostaje terminal
  const methods = (provider?.methods ?? []).filter((m) => (m.form ?? []).every((f) => f.type !== 'multiselect' && f.type !== 'external'))
    // najpierw przeglądarka, klucz API dla tych, którzy go mają
    .sort((a, b) => Number(a.type === 'key') - Number(b.type === 'key'));
  const way = methods[method];
  const fields = shownFields(way?.form ?? [], values);

  const finish = async () => {
    await read();
    setSecret('');
    setMessage(t(`Connected to ${provider!.name}. OpenCode saved the sign-in.`, `Połączono z ${provider!.name}. OpenCode zapisał logowanie u siebie.`, `Conectado a ${provider!.name}. OpenCode guardó la sesión.`));
    done();
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!provider || !way) return;
    await drop();
    setBusy(true);
    setMessage('');
    const form = formAnswer(way.form ?? [], values);
    let mine: typeof live.current;
    try {
      if (way.type === 'key') await invoke('opencode_key', { provider: provider.id, key: secret.trim(), form });
      else {
        const begun = await invoke<Attempt>('opencode_oauth', { provider: provider.id, method: way.id, form });
        mine = live.current = { provider: provider.id, attempt: begun.attemptID };
        setAttempt(begun);
        await invoke('open_url', { url: begun.url });
        await invoke('opencode_oauth_wait', mine);
        if (live.current !== mine) return;
      }
      await finish();
    } catch (error) {
      if (mine && live.current !== mine) return;
      setMessage(explain(error));
    }
    live.current = undefined;
    setAttempt(undefined);
    setBusy(false);
  };
  const sendCode = () => live.current && void invoke('opencode_oauth_code', { ...live.current, code: code.trim() }).catch((error) => setMessage(explain(error)));

  if (!list) return <div className="providers"><small>{message || t('Loading providers…', 'Wczytuję dostawców…', 'Cargando proveedores…')}</small></div>;
  const rank = (p: Provider) => (FIRST.includes(p.id) ? FIRST.indexOf(p.id) : FIRST.length);
  const sorted = [...list].sort((a, b) => rank(a) - rank(b));
  const connected = list.filter((p) => p.connected).map((p) => p.name);
  return (
    <form className="providers login" onSubmit={submit}>
      {connected.length > 0 && <small>✓ {t('Connected', 'Połączono', 'Conectado')}: {connected.join(', ')}</small>}
      <label>
        <span>{t('Provider', 'Dostawca', 'Proveedor')}</span>
        <select value={chosen} disabled={busy && !attempt} onChange={(e) => { reset(); setMethod(0); setChosen(e.target.value); }}>
          <option value="" disabled>{t('Choose…', 'Wybierz…', 'Elige…')}</option>
          {sorted.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      {methods.length > 1 && (
        <label>
          <span>{t('How to sign in', 'Sposób logowania', 'Cómo iniciar sesión')}</span>
          <select value={method} disabled={busy && !attempt} onChange={(e) => { reset(); setMethod(Number(e.target.value)); }}>
            {methods.map((m, i) => <option key={i} value={i}>{m.label ?? t('API key', 'Klucz API', 'Clave API')}</option>)}
          </select>
        </label>
      )}
      {fields.map((f) => (
        <label key={f.key}>
          <span>{f.title ?? f.key}</span>
          {f.type === 'boolean' ? (
            <select value={String(values[f.key] ?? f.default ?? false)} disabled={busy} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}>
              <option value="true">{t('Yes', 'Tak', 'Sí')}</option>
              <option value="false">{t('No', 'Nie', 'No')}</option>
            </select>
          ) : f.options?.length && !f.custom ? (
            <select required={f.required} value={values[f.key] ?? String(f.default ?? '')} disabled={busy} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}>
              <option value="" disabled={f.required}>{t('Choose…', 'Wybierz…', 'Elige…')}</option>
              {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          ) : (
            <input required={f.required} placeholder={f.placeholder} value={values[f.key] ?? String(f.default ?? '')} disabled={busy} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
          )}
          {f.description && <small>{f.description}</small>}
        </label>
      ))}
      {way?.type === 'key' && (
        <label>
          <span>{way.label ?? t('API key', 'Klucz API', 'Clave API')}</span>
          <input type="password" autoComplete="off" required value={secret} disabled={busy} onChange={(e) => setSecret(e.target.value)} />
        </label>
      )}
      {attempt && (
        <>
          <p className="note">{attempt.instructions || t('Finish signing in in your browser…', 'Dokończ logowanie w przeglądarce…', 'Termina de iniciar sesión en el navegador…')}</p>
          {(attempt.mode === 'code' || attempt.paste) && (
            <label>
              <span>{t('Code from the page', 'Kod ze strony', 'Código de la página')}</span>
              <input autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} />
              <button type="button" className="act" disabled={!code.trim()} onClick={sendCode}>{t('Send the code', 'Wyślij kod', 'Enviar el código')}</button>
            </label>
          )}
          <button type="button" className="act" onClick={reset}>{t('Cancel', 'Anuluj', 'Cancelar')}</button>
        </>
      )}
      {message && <p className="message">{message}</p>}
      {way && !attempt && (
        <button className="submit" disabled={busy}>
          {way.type === 'key' ? t('Save in OpenCode', 'Zapisz w OpenCode', 'Guardar en OpenCode') : t('Sign in in the browser', 'Zaloguj się w przeglądarce', 'Iniciar sesión en el navegador')}
        </button>
      )}
      <p className="switch">
        {t('Is your provider missing?', 'Nie ma Twojego dostawcy?', '¿Falta tu proveedor?')}{' '}
        <button type="button" onClick={() => void invoke('agent_login', { tool: 'opencode' }).then(() => read().then(done), (error) => setMessage(explain(error)))}>
          {t('Sign in in a terminal', 'Zaloguj się w terminalu', 'Inicia sesión en un terminal')}
        </button>
      </p>
    </form>
  );
}
