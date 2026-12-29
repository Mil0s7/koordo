// Karta Blendera w oknie MCP: instalacja, dodatek z serwerem od Blender Lab i otwarcie programu.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { EditorConnection, editorAccess, editorNote, useConnection } from './EditorConnection.tsx';
import { Avatar } from './Chat.tsx';
import { t } from './i18n.ts';
import { Get } from './Install.tsx';
import { CardHeader, IntegrationCard } from './IntegrationCard.tsx';
import { Mark } from './Mark.tsx';
import { icons, SupabaseStep } from './SupabaseStep.tsx';

type Status = { installed: boolean; ready: boolean };

export function Blender({ folder, enabled, close }: { folder: string; enabled: boolean; close: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const { online, check } = useConnection('blender', !!status?.ready);
  const [opening, setOpening] = useState(false);
  // wraca dopiero, gdy Blender odpowie albo minie 30 s
  const open = () => {
    setError('');
    setOpening(true);
    void invoke('blender_open').then(check, (e) => setError(String(e))).finally(() => setOpening(false));
  };
  const read = () => void invoke<Status>('blender_status').then(setStatus, (e) => setError(String(e)));
  useEffect(() => {
    read();
    // Blender instaluje się i otwiera poza Koordo
    const timer = setInterval(read, 3000);
    return () => clearInterval(timer);
  }, []);
  /** `access`: po samej instalacji programu dodatek dochodzi od razu, ale MCP włączasz osobno. */
  const connect = async (access: boolean) => {
    setError('');
    setWorking(true);
    try {
      if (!status?.ready) await invoke('blender_connect');
      if (access) editorAccess(folder, 'blender', true);
    } catch (e) {
      setError(String(e));
    } finally {
      setWorking(false);
      read();
    }
  };
  return (
    <article className="message" data-card="blender">
      <Avatar name="koordo" color="" />
      <div className="body">
        <CardHeader />
        <IntegrationCard className="supabase-card">
          <div className="title">
            <Mark service="blender" />
            Blender
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>
          {status && (
            <>
              <SupabaseStep pending={!status.installed} icon={icons.download} title={t('Program', 'Program', 'Programa')} detail={online ? t('Blender is open', 'Blender jest otwarty', 'Blender está abierto') : status.installed ? t('Blender installed', 'Blender zainstalowany', 'Blender instalado') : t('Install Blender 5.1 or newer', 'Zainstaluj Blendera 5.1 lub nowszego', 'Instala Blender 5.1 o posterior')}>
                {!status.installed && <Get program="blender" done={() => void connect(false)} />}
                {status.ready && !online && <button className={opening ? 'action spinning' : 'action'} aria-busy={opening} disabled={opening} onClick={open}>
                  {t('Open Blender', 'Otwórz Blendera', 'Abrir Blender')}
                </button>}
              </SupabaseStep>
              {(status.installed || working) && !status.ready && (
                <SupabaseStep pending icon={icons.bolt} title={t('Blender Lab add-on', 'Dodatek Blender Lab', 'Complemento Blender Lab')}
                  detail={working ? t('Connecting…', 'Łączę…', 'Conectando…') : t('Close Blender first. Koordo installs the add-on, MCP server and uv if needed.', 'Najpierw zamknij Blendera. Koordo zainstaluje dodatek, serwer MCP i w razie potrzeby uv.', 'Cierra Blender primero. Koordo instala el complemento, el servidor MCP y uv si hace falta.')}>
                  <button className={working ? 'action spinning' : 'action'} aria-busy={working} disabled={working} onClick={() => connect(true)}>{t('Install and connect', 'Zainstaluj i połącz', 'Instalar y conectar')}</button>
                </SupabaseStep>
              )}
              {status.ready && <EditorConnection folder={folder} editor="blender" enabled={enabled} />}
              {status.installed && !status.ready && <p className="gcloud-warning">{editorNote('blender')}</p>}
            </>
          )}
          {error && <pre>{error}</pre>}
        </IntegrationCard>
      </div>
    </article>
  );
}
