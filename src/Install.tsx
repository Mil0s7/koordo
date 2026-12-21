// Karta w czacie: programy, których Koordo potrzebuje, a nie ma ich na tym komputerze. Niczego nie instaluje, otwiera oficjalną stronę.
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

// zamknięte wiersze nie wracają także po ponownym uruchomieniu; nowy brak pokaże się znowu
const CLOSED = 'install-closed';
const closedOnes = (): string[] => JSON.parse(localStorage.getItem(CLOSED) ?? '[]');

export function Install({ folder, tools }: { folder: string; tools: Tool[] }) {
  const [missing, setMissing] = useState<Program[]>([]);
  const [gitlab, setGitlab] = useState(false);
  const [closed, setClosed] = useState(closedOnes);
  useEffect(() => {
    const read = () => void Promise.all([missingPrograms(folder), invoke<string | null>('gitlab', { folder })]).then(([found, lab]) => (setMissing(found), setGitlab(!!lab)), () => {});
    read();
    window.addEventListener('focus', read);
    return () => window.removeEventListener('focus', read);
  }, [folder]);

  const rows = needed(missing, tools, gitlab).filter((program) => !closed.includes(program));
  if (!rows.length) return null;
  const close = () => {
    const all = [...new Set([...closed, ...rows])];
    localStorage.setItem(CLOSED, JSON.stringify(all));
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
            {t('Programs to install', 'Programy do zainstalowania', 'Programas por instalar')}: {rows.length}
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>
          {rows.map((program) => (
            <Row
              key={program}
              state="wait"
              text={
                <>
                  {program === 'git' || program === 'python' ? <TechMark name={program === 'git' ? 'Git' : 'Python'} /> : program === 'node' ? <TechMark name="npm" /> : program === 'gh' || program === 'glab' ? <Mark service={program === 'gh' ? 'github' : 'gitlab'} /> : <Avatar name={program} color="" tool={program} size={17} />}
                  {PROGRAMS[program].name}
                  <small>{why(program)}</small>
                </>
              }
            >
              <Download program={program} />
            </Row>
          ))}
          <small>{t('I did not find them on this computer. Restart Koordo after installing.', 'Nie znalazłem ich na tym komputerze. Po instalacji uruchom Koordo ponownie.', 'No los encontré en este equipo. Reinicia Koordo después de instalarlos.')}</small>
        </div>
      </div>
    </article>
  );
}
