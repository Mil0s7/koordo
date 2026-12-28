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

export function Blender({ close }: { close: () => void }) {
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
  const connect = () => {
    setError('');
    setWorking(true);
    void invoke('blender_connect').catch((e) => setError(String(e))).finally(() => (setWorking(false), read()));
  };
  const open = () => {
    setError('');
    void invoke('blender_open').catch((e) => setError(String(e)));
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
              <Row state={working ? 'now' : status.ready ? 'done' : 'wait'} text={working
                ? t('Installing, this can take a few minutes…', 'Instaluję, to może potrwać kilka minut…', 'Instalando, puede tardar unos minutos…')
                : status.ready ? t('Add-on and MCP server installed', 'Dodatek i serwer MCP zainstalowane', 'Complemento y servidor MCP instalados') : t('Close Blender and install the add-on with the MCP server', 'Zamknij Blendera i zainstaluj dodatek z serwerem MCP', 'Cierra Blender e instala el complemento con el servidor MCP')}>
                {status.installed && !status.ready && !working && (
                  <button className="action" onClick={connect}>
                    {t('Install', 'Zainstaluj', 'Instalar')}
                  </button>
                )}
              </Row>
              {!status.ready && <small>{t('Both are official, from Blender Lab. Koordo also installs uv if it is missing.', 'Oba są oficjalne, od Blender Lab. Koordo doinstaluje też uv, jeśli go brakuje.', 'Ambos son oficiales, de Blender Lab. Koordo también instala uv si falta.')}</small>}
              <Row state={status.connected ? 'done' : 'wait'} text={status.connected ? t('Blender is open and waiting for agents', 'Blender jest otwarty i czeka na agentów', 'Blender está abierto y espera a los agentes') : t('Open Blender', 'Otwórz Blendera', 'Abre Blender')}>
                {status.ready && !status.connected && !working && (
                  <button className="action" onClick={open}>
                    {t('Open Blender', 'Otwórz Blendera', 'Abrir Blender')}
                  </button>
                )}
              </Row>
              {status.ready && !status.connected && <small>{t('If you open it yourself, first turn on Preferences → System → Network → Allow Online Access.', 'Jeśli otwierasz go sam, włącz najpierw Preferences → System → Network → Allow Online Access.', 'Si lo abres tú, activa antes Preferences → System → Network → Allow Online Access.')}</small>}
              {status.ready && <Row state="wait" text={t('Now switch it on in the MCP window', 'Teraz włącz go w oknie MCP', 'Ahora actívalo en la ventana MCP')} />}
              <small>{t('Once it is on, agents run Python scripts in Blender with access to your files. Save your scene first.', 'Gdy go włączysz, agenci uruchamiają w Blenderze skrypty Pythona z dostępem do Twoich plików. Najpierw zapisz scenę.', 'Al activarlo, los agentes ejecutan scripts de Python en Blender con acceso a tus archivos. Guarda antes tu escena.')}</small>
            </>
          )}
          {error && <pre>{error}</pre>}
        </IntegrationCard>
      </div>
    </article>
  );
}
