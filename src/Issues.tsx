// The #github channel: open issues of the project's repository, each with a "Fix" button that hands it to the team.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { Web } from './Chat.tsx';
import { t } from './i18n.ts';
import type { GithubIssue } from './state.ts';
import { ChannelIcon } from './ChannelIcon.tsx';

type Props = { folder: string; repo: string; fix: (issue: GithubIssue) => void; signIn: () => void };

export function Issues({ folder, repo, fix, signIn }: Props) {
  const [issues, setIssues] = useState<GithubIssue[]>();
  const [error, setError] = useState('');
  const [round, setRound] = useState(0);
  useEffect(() => {
    let gone = false;
    setIssues(undefined);
    setError('');
    invoke<GithubIssue[]>('github_issues', { folder }).then(
      (list) => !gone && setIssues(list),
      (e) => !gone && setError(String(e)),
    );
    return () => void (gone = true);
  }, [folder, repo, round]);

  return (
    <main>
      <div className="header">
        <ChannelIcon name="github" />
        github
        <div className="filter">
          <button disabled={!issues && !error} onClick={() => setRound(round + 1)}>{t('Refresh', 'Odśwież', 'Actualizar')}</button>
        </div>
      </div>
      <div className="messages board">
        {error ? (
          <div className="issue" role="alert">
            <p>{error}</p>
            <button className="status run" onClick={signIn}>{t('Open the GitHub card', 'Otwórz kartę GitHub', 'Abrir la tarjeta de GitHub')}</button>
          </div>
        ) : !issues ? (
          <p className="empty" role="status">{t('Loading issues…', 'Wczytuję zgłoszenia…', 'Cargando incidencias…')}</p>
        ) : (
          issues.length === 0 && <p className="empty">{t(`No open issues in ${repo}.`, `Brak otwartych zgłoszeń w ${repo}.`, `No hay incidencias abiertas en ${repo}.`)}</p>
        )}
        {issues?.map((issue) => (
          <div className="note issue" key={issue.number}>
            {/* anyone can write an issue, so it is shown as plain text: no links, no remote images */}
            <details>
              <summary><b>#{issue.number}</b> {issue.title}</summary>
              <pre>{issue.body.trim() || t('No description.', 'Brak opisu.', 'Sin descripción.')}</pre>
            </details>
            <small>
              {[issue.author?.login, new Date(issue.createdAt).toLocaleDateString(t('en-GB', 'pl-PL', 'es-ES')), ...issue.labels.map((l) => l.name)].filter(Boolean).join(' · ')}
            </small>
            <button className="status run" onClick={() => fix(issue)} title={t('Send this to the team', 'Wyślij to do zespołu', 'Enviar esto al equipo')}>
              ▶ {t('Fix', 'Napraw', 'Arreglar')}
            </button>
            <Web url={issue.url} />
          </div>
        ))}
      </div>
    </main>
  );
}
