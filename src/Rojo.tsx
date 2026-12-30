import { useEffect, useRef, useState } from 'react';
import { invoke } from './invoke.ts';
import { t } from './i18n.ts';
import { icons, SupabaseStep } from './SupabaseStep.tsx';
import logo from './logos/rojo.svg';

type Status = { installed: boolean; projects: string[]; project?: string; port?: number; ready: boolean; conflict: boolean; plugin?: boolean };
const plugin = 'https://create.roblox.com/store/asset/13916111004/Rojo-7';

export function Rojo({ folder }: { folder: string }) {
  const [status, setStatus] = useState<Status>();
  const [selection, select] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const project = status?.project || (status?.projects.includes(selection) ? selection : status?.projects[0]);
  async function run(action: string) {
    if (pending.current) return;
    pending.current = true;
    setError('');
    if (action !== 'status') setBusy(true);
    try {
      if (action === 'install') await invoke('rojo_install');
      setStatus(await invoke<Status>('rojo', { folder, action: action === 'install' ? 'status' : action, project: project || null }));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
      pending.current = false;
    }
  }
  useEffect(() => { void run('status'); }, [folder]);
  useEffect(() => {
    if (!status || error || busy) return;
    const timer = setTimeout(() => void run('status'), status.port ? 2000 : 5000);
    return () => clearTimeout(timer);
  }, [status, error, busy]);

  const running = !!status?.port;
  const detail = !status ? t('Checking…', 'Sprawdzam…', 'Comprobando…')
    : !status.installed && !running ? t('Optional CLI for syncing Luau files', 'Opcjonalne narzędzie do synchronizacji plików Luau', 'Herramienta opcional para sincronizar archivos Luau')
    : running ? (status.ready ? t('Server ready. Click Connect when Rojo asks in Studio. No prompt? Restart Studio.', 'Serwer działa. Kliknij Connect, gdy Rojo zapyta w Studio. Nie pyta? Uruchom Studio ponownie.', 'Servidor listo. Haz clic en Connect cuando Rojo pregunte en Studio. ¿No pregunta? Reinicia Studio.') : t('Starting…', 'Uruchamiam…', 'Iniciando…')) + ' 127.0.0.1:' + status.port
    : project ? project
    : status.conflict ? t('rojo-src already exists. Add a .project.json file.', 'Folder rojo-src już istnieje. Dodaj plik .project.json.', 'Ya existe rojo-src. Añade un archivo .project.json.')
    : t('Create default.project.json and rojo-src for new scripts. Existing scripts stay in Studio.', 'Utwórz default.project.json i rojo-src na nowe skrypty. Obecne skrypty zostaną w Studio.', 'Crea default.project.json y rojo-src para scripts nuevos. Los existentes quedan en Studio.');
  const action = running ? 'stop' : !status?.installed ? 'install' : project ? 'start' : 'init';
  const label = { stop: t('Stop', 'Zatrzymaj', 'Detener'), install: t('Install Rojo', 'Zainstaluj Rojo', 'Instalar Rojo'), start: t('Start Rojo', 'Uruchom Rojo', 'Iniciar Rojo'), init: t('Set up', 'Skonfiguruj', 'Configurar') }[action];
  return <>
    <SupabaseStep title={<><img className="mark" src={logo} alt="" />Rojo</>} pending={!status?.ready} icon={icons.folder} detail={<>
      {(!status || !status.installed || running || status.projects.length < 2) && <span role="status">{running && <>{status?.project}<br /></>}{detail}</span>}
      {status?.installed && status.projects.length > 1 && !running && <select className="rojo-project" aria-label={t('Rojo project', 'Projekt Rojo', 'Proyecto Rojo')} value={project} disabled={busy} onChange={e => select(e.target.value)}>
        {status.projects.map(p => <option key={p}>{p}</option>)}
      </select>}
    </>}>
      {running && !status.plugin && <button className="action quiet" onClick={() => void invoke('open_url', { url: plugin }).catch(e => setError(String(e)))}>{t('Studio plugin', 'Wtyczka Studio', 'Plugin de Studio')}</button>}
      {error ? <button className="action" onClick={() => void run('status')}>{t('Refresh', 'Odśwież', 'Actualizar')}</button>
        : status && !(action === 'init' && status.conflict) && <button className="action" disabled={busy} aria-busy={busy} onClick={() => void run(action)}>{busy ? t('Working…', 'Chwileczkę…', 'Procesando…') : label}</button>}
    </SupabaseStep>
    {error && <pre role="alert">{error}</pre>}
  </>;
}
