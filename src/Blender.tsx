// Karta Blendera w oknie MCP: instalacja, dodatek z serwerem od Blender Lab i otwarcie programu.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { Avatar } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { t } from './i18n.ts';
import { Get } from './Install.tsx';
import { IntegrationCard } from './IntegrationCard.tsx';
import { Mark } from './Mark.tsx';

type Status = { installed: boolean; ready: boolean; connected: boolean };

export function Blender({ folder, enabled, close }: { folder: string; enabled: boolean; close: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const read = () => void invoke<Status>('blender_status').then(setStatus, (e) => setError(String(e)));
  useEffect(() => {
    read();
    // Blender instaluje się i otwiera poza Koordo
    const timer = setInterval(read, 3000);
    return () => clearInterval(timer);
  }, []);
  const connect = async () => {
    setError('');
    setWorking(true);
    try {
      if (!status?.ready) await invoke('blender_connect');
      window.dispatchEvent(new CustomEvent('blender-linked', { detail: { folder } }));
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
        <header>
          <strong>koordo</strong>
        </header>
        <IntegrationCard>
          <div className="title">
            <Mark service="blender" />
            Blender
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>
          {status && (
            <>
              <Row state={status.installed ? 'done' : 'wait'} text={status.installed ? t('Blender installed', 'Blender zainstalowany', 'Blender instalado') : t('Install Blender 5.1 or newer', 'Zainstaluj Blendera 5.1 lub nowszego', 'Instala Blender 5.1 o posterior')}>
                {!status.installed && <Get program="blender" done={read} />}
              </Row>
              <Row state={working ? 'now' : status.ready && enabled ? 'done' : 'wait'} text={working
                ? t('Connecting…', 'Łączę…', 'Conectando…')
                : status.ready && enabled ? t('Blender MCP enabled for this project', 'Blender MCP włączony w tym projekcie', 'Blender MCP activado en este proyecto')
                : status.ready ? t('Enable Blender MCP in this project', 'Włącz Blender MCP w tym projekcie', 'Activa Blender MCP en este proyecto')
                : t('Close Blender before installing the add-on and MCP server', 'Zamknij Blendera przed instalacją dodatku i serwera MCP', 'Cierra Blender antes de instalar el complemento y el servidor MCP')}>
                {status.installed && (!status.ready || !enabled) && !working && (
                  <button className="action" onClick={connect}>
                    {t('Connect Blender', 'Połącz Blender', 'Conectar Blender')}
                  </button>
                )}
              </Row>
              {!status.ready && <small>{t('Koordo installs the Blender Lab add-on, MCP server and uv if needed.', 'Koordo zainstaluje dodatek Blender Lab, serwer MCP i w razie potrzeby uv.', 'Koordo instala el complemento de Blender Lab, el servidor MCP y uv si hace falta.')}</small>}
              {status.ready && enabled && <Row state="done" text={status.connected
                ? t('Blender responded to MCP', 'Blender odpowiedział przez MCP', 'Blender respondió por MCP')
                : t('Blender opens automatically when an agent needs the scene.', 'Blender otworzy się automatycznie, gdy agent będzie potrzebował sceny.', 'Blender se abrirá cuando un agente necesite la escena.')} />}
              <small>{t('Once it is on, agents run Python scripts in Blender with access to your files. Save your scene first.', 'Gdy go włączysz, agenci uruchamiają w Blenderze skrypty Pythona z dostępem do Twoich plików. Najpierw zapisz scenę.', 'Al activarlo, los agentes ejecutan scripts de Python en Blender con acceso a tus archivos. Guarda antes tu escena.')}</small>
            </>
          )}
          {error && <pre>{error}</pre>}
        </IntegrationCard>
      </div>
    </article>
  );
}
