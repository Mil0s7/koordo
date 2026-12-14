// Karta Supabase w czacie: logowanie tokenem, wybór istniejącego projektu albo założenie nowego, po Twoim kliknięciu.
import { invoke } from '@tauri-apps/api/core';
import { useLayoutEffect, useRef, useState, useEffect } from 'react';
import { Avatar, Web } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';

type Project = { id: string; name: string };
type Status = { projects: Project[] | null; linked: Project | null };

export function Supabase({ folder, close }: { folder: string; close: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [doing, setDoing] = useState<'' | 'login' | 'connect' | 'create'>('');
  const [error, setError] = useState('');
  const [token, setToken] = useState('');
  const [pick, setPick] = useState('');
  const [name, setName] = useState('');
  const [changing, setChanging] = useState(false);
  const card = useRef<HTMLElement>(null);

  const read = () => invoke<Status>('supabase_status', { folder }).then(setStatus);
  useEffect(() => {
    read();
  }, [folder]);
  useLayoutEffect(() => {
    card.current?.scrollIntoView({ block: 'nearest' });
  }, [status, doing, error, changing]);

  const run = (step: 'login' | 'connect' | 'create', action: () => Promise<unknown>) => {
    setDoing(step);
    setError('');
    action()
      .then(async (result) => {
        await read();
        setToken('');
        setChanging(false);
        if (step !== 'login') {
          window.dispatchEvent(new Event('project-changed'));
          // ślad na czacie, jak przy wdrożeniu na Cloudflare
          window.dispatchEvent(new CustomEvent('supabase-linked', { detail: { folder, name: (result as Project).name, created: step === 'create' } }));
          setTimeout(close, 4000);
        }
      })
      .catch((e) => setError(String(e)))
      .finally(() => setDoing(''));
  };
  const projects = status?.projects ?? [];
  const choice = pick || projects[0]?.id || '';
  const linked = status?.linked && !changing ? status.linked : null;

  return (
    <article className="message" ref={card}>
      <Avatar name="koordo" color="" />
      <div className="body">
        <header>
          <strong>koordo</strong>
        </header>
        <div className="card cloud">
          <div className="title">
            <Mark service="supabase" />
            Supabase
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>

          {!status ? (
            <Row state="now" text={t('Checking sign-in…', 'Sprawdzam logowanie…', 'Comprobando la sesión…')} />
          ) : status.projects ? (
            <Row state="done" text={t('Signed in', 'Zalogowano', 'Sesión iniciada')} />
          ) : (
            <>
              <Row state={doing === 'login' ? 'now' : error ? 'failed' : 'wait'} text={t('Sign in with an access token', 'Zaloguj się tokenem dostępu', 'Iniciar sesión con un token de acceso')} />
              <div className="fields">
                <input type="password" placeholder="sbp_…" aria-label={t('Access token', 'Token dostępu', 'Token de acceso')} value={token} onChange={(e) => setToken(e.target.value)} />
                <button className="action" onClick={() => invoke('open_url', { url: 'https://supabase.com/dashboard/account/tokens' }).catch((e) => setError(String(e)))}>
                  {t('Get token', 'Weź token', 'Obtener token')}
                </button>
                <button className="action" disabled={!token || doing === 'login'} onClick={() => run('login', () => invoke('supabase_login', { token }))}>
                  {t('Sign in', 'Zaloguj', 'Iniciar sesión')}
                </button>
              </div>
            </>
          )}

          {status?.projects &&
            (linked ? (
              <Row state="done" text={linked.name}>
                <span className="after">
                  <Web url={`https://supabase.com/dashboard/project/${linked.id}`} />
                  <button className="action" onClick={() => setChanging(true)}>
                    {t('Change', 'Zmień', 'Cambiar')}
                  </button>
                </span>
              </Row>
            ) : (
              <>
                {projects.length > 0 && (
                  <>
                    <Row state={doing === 'connect' ? 'now' : 'wait'} text={t('Use an existing project', 'Użyj istniejącego projektu', 'Usar un proyecto existente')} />
                    <div className="fields">
                      <select aria-label={t('Project', 'Projekt', 'Proyecto')} value={choice} onChange={(e) => setPick(e.target.value)}>
                        {projects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                      <button className="action" disabled={doing !== ''} onClick={() => run('connect', () => invoke('supabase_connect', { folder, id: choice }))}>
                        {t('Connect', 'Połącz', 'Conectar')}
                      </button>
                    </div>
                  </>
                )}
                <Row state={doing === 'create' ? 'now' : 'wait'} text={t('Or create a new project', 'Albo załóż nowy projekt', 'O crea un proyecto nuevo')} />
                <div className="fields">
                  <input aria-label={t('Project name', 'Nazwa projektu', 'Nombre del proyecto')} placeholder={t('Project name', 'Nazwa projektu', 'Nombre del proyecto')} value={name} onChange={(e) => setName(e.target.value)} />
                  <button className="action" disabled={!name.trim() || doing !== ''} onClick={() => run('create', () => invoke('supabase_create', { folder, name }))}>
                    {t('Create', 'Załóż', 'Crear')}
                  </button>
                </div>
              </>
            ))}

          {error && <pre>{error}</pre>}
        </div>
      </div>
    </article>
  );
}
