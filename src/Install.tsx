// Karta w czacie: programy, których Koordo potrzebuje, a nie ma ich na tym komputerze. Git, CLI i Node/Python instaluje
// menedżerem pakietów systemu (install.rs); agentów i to, czego system nie zainstaluje, otwiera na oficjalnej stronie.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { Avatar } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';
import { needed, type Program, type Tool } from './state.ts';
import { TechMark } from './Tech.tsx';

const PROGRAMS: Record<Program, { name: string; url: string }> = {
  git: { name: 'Git', url: 'https://git-scm.com/downloads' },
  gh: { name: 'GitHub CLI', url: 'https://cli.github.com/' },
  glab: { name: 'GitLab CLI', url: 'https://gitlab.com/gitlab-org/cli/#installation' },
  node: { name: 'Node.js', url: 'https://nodejs.org/en/download' },
  python: { name: 'Python', url: 'https://www.python.org/downloads/' },
  claude: { name: 'Claude Code', url: 'https://code.claude.com/docs/en/setup' },
  codex: { name: 'Codex (ChatGPT)', url: 'https://developers.openai.com/codex/cli' },
  opencode: { name: 'OpenCode', url: 'https://opencode.ai/docs/' },
  agy: { name: 'Antigravity', url: 'https://antigravity.google/download' },
  qwen: { name: 'Qwen Code', url: 'https://github.com/QwenLM/qwen-code' },
  cursor: { name: 'Cursor CLI', url: 'https://cursor.com/cli' },
};

export const missingPrograms = (folder?: string) => invoke<Program[]>('missing_programs', { folder });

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
    <button className="action" title={plan} disabled={state === 'now'} onClick={install}>
      {state === 'now' ? t('Installing…', 'Instaluję…', 'Instalando…') : t('Install', 'Zainstaluj', 'Instalar')}
    </button>
  );
}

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
            : t('for an agent on this team', 'dla agenta z zespołu', 'para un agente del equipo');

// zamknięta karta wraca po ponownym uruchomieniu; zamknięta na zawsze chowała programy, o które potem nikt już nie pytał
const CLOSED = 'install-closed';
const closedOnes = (): string[] => JSON.parse(sessionStorage.getItem(CLOSED) ?? '[]');

export function Install({ folder, tools }: { folder: string; tools: Tool[] }) {
  const [missing, setMissing] = useState<Program[]>([]);
  const [gitlab, setGitlab] = useState(false);
  const [closed, setClosed] = useState(closedOnes);
  // polecenie instalacji (null: tylko strona) i stan: 'now' w toku, 'done' gotowe, 'restart' gotowe po ponownym uruchomieniu, inny napis to błąd
  const [plans, setPlans] = useState<Partial<Record<Program, string | null>>>({});
  const [work, setWork] = useState<Partial<Record<Program, string>>>({});
  useEffect(() => {
    const read = () => void Promise.all([missingPrograms(folder), invoke<string | null>('gitlab', { folder })]).then(([found, lab]) => (setMissing(found), setGitlab(!!lab)), () => {});
    read();
    window.addEventListener('focus', read);
    return () => window.removeEventListener('focus', read);
  }, [folder]);

  const wanted = needed(missing, tools, gitlab).filter((program) => !closed.includes(program));
  // zainstalowane zostają na karcie z ptaszkiem, żeby było widać, że się udało
  const rows = [...wanted, ...(Object.keys(work) as Program[]).filter((p) => !wanted.includes(p) && (work[p] === 'done' || work[p] === 'restart'))];
  useEffect(() => {
    for (const program of wanted) if (!(program in plans)) void invoke<string | null>('install_plan', { program }).then((plan) => setPlans((x) => ({ ...x, [program]: plan })), () => {});
  }, [wanted.join()]);
  const busy = Object.values(work).includes('now');
  const install = (program: Program) => {
    setWork((w) => ({ ...w, [program]: 'now' }));
    void invoke('install_program', { program })
      .then(() => null, (e) => String(e))
      .then(async (error) => {
        const found = await missingPrograms(folder).catch(() => missing);
        setMissing(found);
        setWork((w) => ({ ...w, [program]: !found.includes(program) ? 'done' : error ?? 'restart' }));
      });
  };
  // co zobaczysz w trakcie: winget pyta o zgodę administratora, pkexec o hasło, Homebrew o nic
  const during = (plan?: string | null) =>
    plan?.startsWith('winget')
      ? t('installing… Windows may ask for administrator permission: click Yes', 'instaluję… Windows może poprosić o zgodę administratora: kliknij Tak', 'instalando… Windows puede pedir permiso de administrador: pulsa Sí')
      : plan?.startsWith('pkexec')
        ? t('installing… enter your password in the system window', 'instaluję… podaj hasło w okienku systemu', 'instalando… escribe tu contraseña en la ventana del sistema')
        : t('installing with Homebrew…', 'instaluję przez Homebrew…', 'instalando con Homebrew…');
  if (!rows.length) return null;
  const close = () => {
    const all = [...new Set([...closed, ...rows])];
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
        <div className="card cloud">
          <div className="title">
            {t('Programs to install', 'Programy do zainstalowania', 'Programas por instalar')}: {wanted.length}
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>
          {rows.map((program) => {
            const state = work[program];
            const failed = state !== undefined && !['now', 'done', 'restart'].includes(state);
            return (
            <Row
              key={program}
              state={state === 'now' ? 'now' : state === 'done' || state === 'restart' ? 'done' : failed ? 'failed' : 'wait'}
              text={
                <>
                  {program === 'git' || program === 'python' ? <TechMark name={program === 'git' ? 'Git' : 'Python'} /> : program === 'node' ? <TechMark name="Node.js" /> : program === 'gh' || program === 'glab' ? <Mark service={program === 'gh' ? 'github' : 'gitlab'} /> : <Avatar name={program} color="" tool={program} size={17} />}
                  {PROGRAMS[program].name}
                  <small title={plans[program] ?? undefined}>
                    {state === 'now'
                      ? during(plans[program])
                      : state === 'done'
                        ? t('installed', 'zainstalowany', 'instalado')
                        : state === 'restart'
                          ? t('installed, restart Koordo so it sees it', 'zainstalowany, uruchom Koordo ponownie, żeby go widziało', 'instalado, reinicia Koordo para que lo vea')
                          : failed
                            ? state
                            : why(program)}
                  </small>
                </>
              }
            >
              {state === undefined && plans[program] ? (
                <button className="action" title={plans[program]!} disabled={busy} onClick={() => install(program)}>
                  {t('Install', 'Zainstaluj', 'Instalar')}
                </button>
              ) : (state === undefined || failed) && <Download program={program} />}
            </Row>
            );
          })}
          <small>
            {rows.some((p) => !plans[p])
              ? t('I did not find them on this computer. After installing from the page, restart Koordo.', 'Nie znalazłem ich na tym komputerze. Po instalacji ze strony uruchom Koordo ponownie.', 'No los encontré en este equipo. Tras instalar desde la página, reinicia Koordo.')
              : t('I did not find them on this computer.', 'Nie znalazłem ich na tym komputerze.', 'No los encontré en este equipo.')}
          </small>
        </div>
      </div>
    </article>
  );
}
