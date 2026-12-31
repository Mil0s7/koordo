// Karta ComfyUI w oknie MCP: instalacja Comfy Desktop, oficjalny serwer MCP od Comfy Org i otwarcie programu.
import { invoke } from './invoke.ts';
import { useEffect, useState } from 'react';
import { Avatar } from './Chat.tsx';
import { EditorConnection, editorAccess, editorNote, useConnection } from './EditorConnection.tsx';
import { t } from './i18n.ts';
import { Get } from './Install.tsx';
import { CardHeader, IntegrationCard } from './IntegrationCard.tsx';
import { Mark } from './Mark.tsx';
import { icons, SupabaseStep } from './SupabaseStep.tsx';

type Status = { installed: boolean; ready: boolean };

export function ComfyUI({ folder, enabled, close }: { folder: string; enabled: boolean; close: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [working, setWorking] = useState(false);
  const [opened, setOpened] = useState(false);
  const [error, setError] = useState('');
  const { online, names } = useConnection('comfyui', !!status?.installed);
  const read = () => void invoke<Status>('comfyui_status').then(setStatus, (e) => setError(String(e)));
  useEffect(() => {
    read();
    // ComfyUI instaluje się i otwiera poza Koordo
    const timer = setInterval(read, 3000);
    return () => clearInterval(timer);
  }, []);
  const connect = async () => {
    setError('');
    setWorking(true);
    try {
      await invoke('comfyui_connect');
      editorAccess(folder, 'comfyui', true);
    } catch (e) {
      setError(String(e));
    } finally {
      setWorking(false);
      read();
    }
  };
  const open = () => {
    setError('');
    void invoke('comfyui_open').then(() => setOpened(true), (e) => setError(String(e)));
  };
  return (
    <article className="message" data-card="comfyui">
      <Avatar name="koordo" color="" />
      <div className="body">
        <CardHeader />
        <IntegrationCard className="supabase-card">
          <div className="title">
            <Mark service="comfyui" />
            ComfyUI
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>
          {status && (
            <>
              <SupabaseStep pending={!status.installed} icon={icons.download} title={t('Program', 'Program', 'Programa')}
                detail={online ? t(`${names?.[0]} is running`, `${names?.[0]} działa`, `${names?.[0]} está en marcha`)
                  : !status.installed ? t('Install ComfyUI', 'Zainstaluj ComfyUI', 'Instala ComfyUI')
                  : opened ? t('Start ComfyUI in its window', 'Uruchom ComfyUI w jego oknie', 'Inicia ComfyUI en su ventana')
                  : t('ComfyUI installed', 'ComfyUI zainstalowane', 'ComfyUI instalado')}>
                {!status.installed ? <Get program="comfyui" done={read} />
                  : !online && <button className="action" onClick={open}>{t('Open ComfyUI', 'Otwórz ComfyUI', 'Abrir ComfyUI')}</button>}
              </SupabaseStep>
              {status.installed && !status.ready && (
                <SupabaseStep pending icon={icons.bolt} title={t('MCP server', 'Serwer MCP', 'Servidor MCP')}
                  detail={working ? t('Connecting…', 'Łączę…', 'Conectando…') : t('Koordo installs the official server from Comfy Org, and uv if needed.', 'Koordo zainstaluje oficjalny serwer od Comfy Org i w razie potrzeby uv.', 'Koordo instala el servidor oficial de Comfy Org y uv si hace falta.')}>
                  <button className={working ? 'action spinning' : 'action'} aria-busy={working} disabled={working} onClick={connect}>{t('Install and connect', 'Zainstaluj i połącz', 'Instalar y conectar')}</button>
                </SupabaseStep>
              )}
              {status.ready && <EditorConnection folder={folder} editor="comfyui" enabled={enabled} />}
              {!status.ready && <p className="gcloud-warning">{status.installed ? editorNote('comfyui') : t('It works for free on your computer, but needs a powerful graphics card and tens of GB of disk space for models.', 'Działa za darmo na Twoim komputerze, ale wymaga mocnej karty graficznej i dziesiątek GB na modele.', 'Funciona gratis en tu equipo, pero necesita una tarjeta gráfica potente y decenas de GB para los modelos.')}</p>}
            </>
          )}
          {error && <pre>{error}</pre>}
        </IntegrationCard>
      </div>
    </article>
  );
}
