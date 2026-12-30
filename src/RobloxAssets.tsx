import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { assetsWaiting, releaseAssets, skipAssets, subscribeAssets } from './assetsStart.ts';
import { Avatar } from './Chat.tsx';
import { useConnection } from './EditorConnection.tsx';
import { projectEditors } from './editors.ts';
import { t } from './i18n.ts';
import { CardHeader, IntegrationCard } from './IntegrationCard.tsx';
import { invoke } from './invoke.ts';
import { Mark } from './Mark.tsx';
import type { McpServer } from './state.ts';
import { icons, SupabaseStep } from './SupabaseStep.tsx';

type Access = { path: string; exists: boolean; games: { id: string; name: string; allowed: boolean | null; local?: boolean }[] };

// Sprawdzamy bieżący stan Studio także dla projektów sprzed dodania karty.
export function RobloxAssets({ folder }: { folder: string }) {
  const [builtin, setBuiltin] = useState(false);
  useEffect(() => {
    let active = true;
    void invoke<McpServer[]>('mcp_servers', { folder }).then(servers => {
      if (active) setBuiltin(projectEditors(servers, []).includes('roblox'));
    }, () => {});
    return () => { active = false; };
  }, [folder]);
  return builtin ? <AccessCard folder={folder} /> : null;
}

function AccessCard({ folder }: { folder: string }) {
  const { names, online } = useConnection('roblox', true);
  const [data, setData] = useState<Access>();
  const [choice, setChoice] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const checking = useRef(false);
  const shown = useRef(new Set<string>());
  const waiting = useRef('');
  const [closed, setClosed] = useState('');
  const gateWaiting = useSyncExternalStore(subscribeAssets, () => assetsWaiting(folder));
  const read = async (action: 'auto' | 'check' | 'create' = 'auto') => {
    if (checking.current) return;
    checking.current = true;
    if (action !== 'auto') setBusy(true);
    try {
      const next = await invoke<Access>('roblox_assets', { folder, create: action === 'create' });
      for (const game of next.games) if (!game.local && game.allowed !== true) shown.current.add(game.id);
      setData(next);
      const current = next.games.find(g => g.id === choice) ?? (next.games.length === 1 ? next.games[0] : undefined);
      if (action === 'check' && current?.allowed === false) {
        setStatus(t('Studio still has no access to this folder.', 'Studio nadal nie ma dostępu do tego folderu.', 'Studio aún no tiene acceso a esta carpeta.'));
      } else if (action !== 'auto' || current?.allowed) setStatus('');
    } catch {
      setStatus(t('Could not check the folder. Try again.', 'Nie udało się sprawdzić folderu. Spróbuj ponownie.', 'No se pudo comprobar la carpeta. Inténtalo de nuevo.'));
    } finally {
      checking.current = false;
      setBusy(false);
    }
  };
  // Monitor edytora odświeża listę sesji. Po powrocie ze Studio sprawdzamy od razu.
  useEffect(() => {
    if (!online) { setData(undefined); return; }
    const refresh = () => void read();
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [names, online, choice]);
  const games = data?.games ?? [];
  const game = games.find(g => g.id === choice) ?? (games.length === 1 ? games[0] : undefined);
  const key = JSON.stringify(games.map(g => [g.id, g.name]));
  useEffect(() => {
    if (!online || closed === key || !game || games.length !== 1) {
      waiting.current = '';
      return;
    }
    if (game.allowed === false) waiting.current = key;
    if (game.allowed && data?.exists && waiting.current === key) {
      waiting.current = '';
      releaseAssets(folder);
      window.dispatchEvent(new CustomEvent('roblox-assets-ready', { detail: { folder } }));
    }
  }, [online, closed, key, game, games.length, data?.exists, folder]);
  useEffect(() => {
    if (gateWaiting && data && !games.some(g => !g.local && g.allowed === false)) releaseAssets(folder);
  }, [gateWaiting, data, games, folder]);
  if (!online || !data || !games.length || closed === key || !games.some(g => shown.current.has(g.id))) return null;
  const close = t('Close', 'Zamknij', 'Cerrar');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(data.path);
      setStatus(t('Path copied.', 'Skopiowano ścieżkę.', 'Ruta copiada.'));
    } catch {
      setStatus(t('Select and copy the path above.', 'Zaznacz i skopiuj ścieżkę powyżej.', 'Selecciona y copia la ruta de arriba.'));
    }
  };
  return (
    <article className="message" data-card="roblox-assets">
      <Avatar name="koordo" color="" />
      <div className="body">
        <CardHeader />
        <IntegrationCard className="supabase-card">
          <div className="title">
            <Mark service="roblox" />
            {t('Roblox Studio file access', 'Dostęp do plików w Roblox Studio', 'Acceso a archivos en Roblox Studio')}
            <button title={close} aria-label={close} onClick={() => setClosed(key)}>✕</button>
          </div>
          {games.length > 1 && <SupabaseStep icon={icons.folder} pending={!game}
            title={t('Open game', 'Otwarta gra', 'Juego abierto')}
            detail={<select className="pick" aria-label={t('Game', 'Gra', 'Juego')} value={game?.id ?? ''} onChange={e => { setChoice(e.target.value); setStatus(''); }}>
              <option value="" disabled>{t('Select a game', 'Wybierz grę', 'Elige un juego')}</option>
              {games.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>} />}
          {game && (game.local ? (
            <SupabaseStep title={game.name} detail={t('Local game — upload is not used.', 'Gra lokalna — upload nie jest używany.', 'Juego local — no se usa la subida.')} />
          ) : game.allowed === null ? (
            <SupabaseStep pending icon={icons.alert} title={game.name}
              detail={t('Could not read the permissions for this game.', 'Nie udało się odczytać uprawnień tej gry.', 'No se pudieron leer los permisos del juego.')}>
              <button className="action" disabled={busy} onClick={() => void read('check')}>{t('Retry', 'Ponów', 'Reintentar')}</button>
            </SupabaseStep>
          ) : game.allowed ? (
            <SupabaseStep title={game.name} detail={<span role="status">{t('Studio can import files from assets.', 'Studio może importować pliki z folderu assets.', 'Studio puede importar archivos de assets.')}</span>} />
          ) : <>
            <SupabaseStep pending icon={icons.folder} title={t('Project assets', 'Folder z zasobami', 'Carpeta de recursos')}
              detail={<span style={{ userSelect: 'text' }}>{data.path}</span>}>
              {data.exists
                ? <button className="action quiet" onClick={copy}>{t('Copy path', 'Kopiuj ścieżkę', 'Copiar ruta')}</button>
                : <button className="action" disabled={busy} onClick={() => void read('create')}>{t('Create folder', 'Utwórz folder', 'Crear carpeta')}</button>}
            </SupabaseStep>
            {data.exists && <SupabaseStep pending icon={icons.key} title={game.name} detail={t('In Studio, go to Assistant Settings → MCP Permissions → Local file access. Add the assets folder and save. Koordo will check when you return.',
                'W Studio otwórz Ustawienia Asystenta → Uprawnienia MCP → Dostęp do plików lokalnych. Dodaj folder assets i zapisz. Koordo sprawdzi dostęp po powrocie.',
                'En Studio abre Ajustes del asistente → Permisos MCP → Acceso a archivos locales. Añade la carpeta assets y guarda. Koordo lo comprobará al volver.')}>
              <button className={busy ? 'action spinning' : 'action'} disabled={busy} aria-busy={busy} onClick={() => void read('check')}>{t('Check', 'Sprawdź', 'Comprobar')}</button>
            </SupabaseStep>}
            {status && <div className="row" role="status">{status}</div>}
          </>)}
          {gateWaiting && <div className="row"><button className="action quiet" onClick={() => skipAssets(folder)}>{t('Start anyway', 'Start mimo to', 'Iniciar de todos modos')}</button></div>}
        </IntegrationCard>
      </div>
    </article>
  );
}
