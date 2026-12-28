// Karta w czacie: programy, których Koordo potrzebuje, a nie ma ich na tym komputerze. Git, CLI i Node/Python instaluje
// menedżerem pakietów systemu albo oficjalną paczką, agentów ich oficjalnym skryptem (install.rs); czego nie zainstaluje, otwiera na oficjalnej stronie.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { Avatar } from './Chat.tsx';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';
import { needed, type Program, type Tool } from './state.ts';
import { icons, SupabaseStep } from './SupabaseStep.tsx';
import { TechMark } from './Tech.tsx';

const PROGRAMS: Record<Program, { name: string; url: string }> = {
  git: { name: 'Git', url: 'https://git-scm.com/downloads' },
  gh: { name: 'GitHub CLI', url: 'https://cli.github.com/' },
  glab: { name: 'GitLab CLI', url: 'https://gitlab.com/gitlab-org/cli/#installation' },
  node: { name: 'Node.js', url: 'https://nodejs.org/en/download' },
  python: { name: 'Python', url: 'https://www.python.org/downloads/' },
  rust: { name: 'Rust', url: 'https://rustup.rs/' },
  roblox: { name: 'Roblox Studio', url: 'https://create.roblox.com/' },
  blender: { name: 'Blender', url: 'https://www.blender.org/download/' },
  claude: { name: 'Claude Code', url: 'https://code.claude.com/docs/en/setup' },
  codex: { name: 'Codex (ChatGPT)', url: 'https://developers.openai.com/codex/cli' },
  opencode: { name: 'OpenCode', url: 'https://opencode.ai/docs/' },
  agy: { name: 'Antigravity', url: 'https://antigravity.google/docs/install/?tab=cli' },
  qwen: { name: 'Qwen Code', url: 'https://github.com/QwenLM/qwen-code' },
  cursor: { name: 'Cursor CLI', url: 'https://cursor.com/cli' },
};

export const missingPrograms = (folder?: string) => invoke<Program[]>('missing_programs', { folder });
/** Zainstalowany Node albo Python, którego projekt nie przyjmie; `by` to biblioteka z wymaganiem, pusty to sam projekt. */
type Old = { program: Program; version: string; need: string; by: string };
const oldPrograms = (folder: string) => invoke<Old[]>('outdated_programs', { folder });

export const Download = ({ program }: { program: Program }) => (
  <button className="action" title={PROGRAMS[program].url} onClick={() => invoke('open_url', { url: PROGRAMS[program].url })}>
    {t('Download', 'Pobierz', 'Descargar')}
  </button>
);

/** „Zainstaluj” na innej karcie (np. GitHuba), gdy system ma czym; inaczej strona programu. `done` odświeża tę kartę. */
export function Get({ program, done }: { program: Program; done: () => void }) {
  const [plan, setPlan] = useState<string | null>(null);
  const [state, setState] = useState('');
  useEffect(() => void invoke<string | null>('install_plan', { program }).then(setPlan, () => {}), [program]);
  // po błędzie zostaje strona; opis błędu widać po najechaniu
  if (!plan || (state && state !== 'now')) return <span title={state || undefined}><Download program={program} /></span>;
  const install = () => {
    setState('now');
    void invoke('install_program', { program }).then(() => setState(''), (e) => setState(String(e))).finally(done);
  };
  return (
    <button className={state === 'now' ? 'action spinning' : 'action'} aria-busy={state === 'now'} title={plan} disabled={state === 'now'} onClick={install}>
      {state === 'now' ? t('Installing…', 'Instaluję…', 'Instalando…') : t('Install', 'Zainstaluj', 'Instalar')}
    </button>
  );
}

/** Logo i nazwa, jak na liście domen: logo po lewej. */
const label = (program: Program) => (
  <>
    {program === 'git' || program === 'python' || program === 'rust' ? <TechMark name={program === 'git' ? 'Git' : program === 'rust' ? 'Rust' : 'Python'} /> : program === 'node' ? <TechMark name="Node.js" /> : program === 'gh' || program === 'glab' || program === 'roblox' || program === 'blender' ? <Mark service={program === 'gh' ? 'github' : program === 'glab' ? 'gitlab' : program} /> : <Avatar name={program} color="" tool={program} size={14} />}
    {PROGRAMS[program].name}
  </>
);
const detail = (text: string, title?: string | null) => <span title={title ?? text}>{text.charAt(0).toUpperCase() + text.slice(1)}</span>;

const why = (program: Program) =>
  program === 'git'
    ? t('a separate branch for each task', 'osobny branch na każde zadanie', 'una rama para cada tarea')
    : program === 'gh'
      ? t('sending projects to GitHub', 'wysyłanie projektów na GitHuba', 'enviar proyectos a GitHub')
      : program === 'glab'
        ? t('sending projects to GitLab', 'wysyłanie projektów na GitLaba', 'enviar proyectos a GitLab')
        : program === 'node'
          ? t('runs this project (npm)', 'uruchamia ten projekt (npm)', 'ejecuta este proyecto (npm)')
          : program === 'python'
            ? t('runs the Python code of this project', 'uruchamia kod w Pythonie z tego projektu', 'ejecuta el código Python de este proyecto')
            : program === 'rust'
            ? t('compiles this app', 'kompiluje tę aplikację', 'compila esta aplicación')
            : program === 'roblox'
            ? t('opens and tests this game', 'otwiera i testuje tę grę', 'abre y prueba este juego')
            : t('for an agent on this team', 'dla agenta z zespołu', 'para un agente del equipo');

// zamknięta karta wraca po ponownym uruchomieniu; zamknięta na zawsze chowała programy, o które potem nikt już nie pytał
const CLOSED = 'install-closed';
const closedOnes = (): string[] => JSON.parse(sessionStorage.getItem(CLOSED) ?? '[]');

/** czego brakowało przy ostatnim sprawdzeniu, także zanim przełączyłeś projekt */
const lacked = new Map<string, Program[]>();

/** `working`: kto teraz pracuje; po każdej zmianie sprawdzamy od nowa, bo agent mógł dodać kod w innym języku. */
export function Install({ folder, tools, working }: { folder: string; tools: Tool[]; working: string }) {
  const [missing, setMissing] = useState<Program[]>([]);
  const [gitlab, setGitlab] = useState(false);
  const [closed, setClosed] = useState(closedOnes);
  // polecenie instalacji (null: tylko strona) i stan: 'now' w toku, 'done' gotowe, 'restart' gotowe po ponownym uruchomieniu, inny napis to błąd
  const [plans, setPlans] = useState<Partial<Record<Program, string | null>>>({});
  const [work, setWork] = useState<Partial<Record<Program, string>>>({});
  const [old, setOld] = useState<Old[]>([]);
  // aktualizacja: 'now' w toku, 'done' gotowe, inny napis to błąd
  const [updates, setUpdates] = useState<Partial<Record<Program, string>>>({});
  useEffect(() => {
    const read = () => void Promise.all([missingPrograms(folder), invoke<string | null>('gitlab', { folder }), oldPrograms(folder)]).then(([found, lab, stale]) => {
      setMissing(found);
      setGitlab(!!lab);
      setOld(stale);
      const before = lacked.get(folder);
      lacked.set(folder, found);
      // dopiero teraz czegoś zabrakło: karta przeskakuje na dół czatu
      if (before && needed(found, tools, !!lab).some((program) => !before.includes(program))) window.dispatchEvent(new Event('programs-needed'));
    }, () => {});
    read();
    // bez tych programów coś właśnie nie ruszyło, więc zamknięta karta wraca
    const reopen = () => (sessionStorage.removeItem(CLOSED), setClosed([]), read());
    window.addEventListener('focus', read);
    window.addEventListener('programs-needed', reopen);
    return () => (window.removeEventListener('focus', read), window.removeEventListener('programs-needed', reopen));
  }, [folder, working]);

  const wanted = needed(missing, tools, gitlab).filter((program) => !closed.includes(program));
  const stale = old.filter((o) => !closed.includes(`old:${o.program}`) && !missing.includes(o.program));
  // zaktualizowane zostają z ptaszkiem
  const staleRows: (Old & { fixed?: boolean })[] = [...stale, ...(Object.keys(updates) as Program[]).filter((p) => updates[p] === 'done' && !stale.some((o) => o.program === p)).map((program) => ({ program, version: '', need: '', by: '', fixed: true }))];
  // zainstalowane zostają na karcie z ptaszkiem, żeby było widać, że się udało
  const rows = [...wanted, ...(Object.keys(work) as Program[]).filter((p) => !wanted.includes(p) && (work[p] === 'done' || work[p] === 'restart'))];
  useEffect(() => {
    for (const program of [...wanted, ...stale.map((o) => o.program)]) if (!(program in plans)) void invoke<string | null>('install_plan', { program }).then((plan) => setPlans((x) => ({ ...x, [program]: plan })), () => {});
  }, [wanted.join(), stale.map((o) => o.program).join()]);
  const busy = Object.values(work).includes('now') || Object.values(updates).includes('now');
  const update = (program: Program) => {
    setUpdates((u) => ({ ...u, [program]: 'now' }));
    void invoke('install_program', { program, update: true })
      .then(() => null, (e) => String(e))
      .then(async (error) => {
        const now = await oldPrograms(folder).catch(() => old);
        setOld(now);
        const still = now.find((o) => o.program === program);
        // np. Node z nvm: menedżer systemu go nie widzi, więc zostaje strona programu
        setUpdates((u) => ({ ...u, [program]: !still ? 'done' : error ?? t(`still ${still.version}: update it the way you installed it`, `nadal ${still.version}: zaktualizuj go tak, jak go instalowałeś`, `sigue en ${still.version}: actualízalo como lo instalaste`) }));
      });
  };
  const install = (program: Program) => {
    setWork((w) => ({ ...w, [program]: 'now' }));
    void invoke('install_program', { program })
      .then(() => null, (e) => String(e))
      .then(async (error) => {
        const found = await missingPrograms(folder).catch(() => missing);
        setMissing(found);
        setWork((w) => ({ ...w, [program]: !found.includes(program) ? 'done' : error ?? 'restart' }));
        // App.tsx po powrocie do okna sprawdza niezalogowanych agentów; tu to samo od razu po instalacji
        window.dispatchEvent(new Event('focus'));
      });
  };
  // co zobaczysz w trakcie: winget pyta o zgodę administratora, pkexec o hasło, Homebrew o nic
  const during = (plan?: string | null) =>
    plan?.startsWith('winget')
      ? t('installing… Windows may ask for administrator permission: click Yes', 'instaluję… Windows może poprosić o zgodę administratora: kliknij Tak', 'instalando… Windows puede pedir permiso de administrador: pulsa Sí')
      : plan?.startsWith('pkexec')
        ? t('installing… enter your password in the system window', 'instaluję… podaj hasło w okienku systemu', 'instalando… escribe tu contraseña en la ventana del sistema')
        : plan?.includes('://')
          ? t('installing with its official installer…', 'instaluję oficjalnym instalatorem…', 'instalando con su instalador oficial…')
          : t('installing with Homebrew…', 'instaluję przez Homebrew…', 'instalando con Homebrew…');
  if (!rows.length && !staleRows.length) return null;
  const close = () => {
    const all = [...new Set([...closed, ...rows, ...stale.map((o) => `old:${o.program}`)])];
    sessionStorage.setItem(CLOSED, JSON.stringify(all));
    setClosed(all);
  };
  return (
    <article className="message" data-card="install">
      <Avatar name="koordo" color="" />
      <div className="body">
        <header>
          <strong>koordo</strong>
        </header>
        <div className="card cloud supabase-card">
          <div className="title">
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d={icons.download} /></svg>
            {!staleRows.length
              ? `${t('Programs to install', 'Programy do zainstalowania', 'Programas por instalar')}: ${wanted.length}`
              : !rows.length
                ? `${t('Programs to update', 'Programy do aktualizacji', 'Programas por actualizar')}: ${stale.length}`
                : t('Programs to install or update', 'Programy do zainstalowania lub aktualizacji', 'Programas por instalar o actualizar')}
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>
          {rows.map((program) => {
            const state = work[program];
            const failed = state !== undefined && !['now', 'done', 'restart'].includes(state);
            return (
            <SupabaseStep key={program} pending={state !== 'done' && state !== 'restart'} icon={failed ? icons.alert : icons.download} title={label(program)}
              detail={detail(state === 'now'
                ? during(plans[program])
                : state === 'done'
                  ? t('installed', 'zainstalowany', 'instalado')
                  : state === 'restart'
                    ? t('installed, restart Koordo so it sees it', 'zainstalowany, uruchom Koordo ponownie, żeby go widziało', 'instalado, reinicia Koordo para que lo vea')
                    : failed ? state : why(program), state === undefined ? plans[program] : undefined)}>
              {(state === undefined || state === 'now') && plans[program] ? (
                <button className={state === 'now' ? 'action spinning' : 'action'} aria-busy={state === 'now'} title={plans[program]!} disabled={busy} onClick={() => install(program)}>
                  {state === 'now' ? t('Installing…', 'Instaluję…', 'Instalando…') : t('Install', 'Zainstaluj', 'Instalar')}
                </button>
              ) : (state === undefined || failed) && <Download program={program} />}
            </SupabaseStep>
            );
          })}
          {staleRows.map((o) => {
            const state = updates[o.program];
            const failed = state !== undefined && state !== 'now' && state !== 'done';
            const fixed = state === 'done' || o.fixed;
            return (
              <SupabaseStep key={`old ${o.program}`} pending={!fixed} icon={failed ? icons.alert : icons.download} title={label(o.program)}
                detail={detail(state === 'now'
                  ? t('updating…', 'aktualizuję…', 'actualizando…')
                  : fixed
                    ? t('updated', 'zaktualizowany', 'actualizado')
                    : failed
                      ? state
                      : `${t(`${o.version} is too old`, `${o.version} jest za stary`, `${o.version} es demasiado antiguo`)}: ${o.by || t('this project', 'ten projekt', 'este proyecto')} ${t('needs', 'wymaga', 'necesita')} ${o.need}`)}>
                {fixed ? null : !failed && plans[o.program] ? (
                  <button className={state === 'now' ? 'action spinning' : 'action'} aria-busy={state === 'now'} title={plans[o.program]!} disabled={busy} onClick={() => update(o.program)}>
                    {t('Update', 'Aktualizuj', 'Actualizar')}
                  </button>
                ) : state !== 'now' && <Download program={o.program} />}
              </SupabaseStep>
            );
          })}
          {rows.length > 0 && <small>
            {rows.some((p) => !plans[p])
              ? t('I did not find them on this computer. After installing from the page, restart Koordo.', 'Nie znalazłem ich na tym komputerze. Po instalacji ze strony uruchom Koordo ponownie.', 'No los encontré en este equipo. Tras instalar desde la página, reinicia Koordo.')
              : t('I did not find them on this computer.', 'Nie znalazłem ich na tym komputerze.', 'No los encontré en este equipo.')}
          </small>}
        </div>
      </div>
    </article>
  );
}
