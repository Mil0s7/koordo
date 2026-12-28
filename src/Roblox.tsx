// Karta Roblox Studio w oknie MCP: instalacja, otwarcie i włączenie serwera, który jest wbudowany w Studio.
// Nie ma tu logowania w Koordo: użytkownik loguje się w samym Studio, a włączyć serwer też może tylko tam.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { Avatar } from './Chat.tsx';
import { Row } from './Cloud.tsx';
import { t } from './i18n.ts';
import { Get } from './Install.tsx';
import { IntegrationCard } from './IntegrationCard.tsx';
import { Mark } from './Mark.tsx';

const GUIDE = 'https://create.roblox.com/docs/studio/mcp#enable-the-mcp-server-in-studio';

type Status = { supported: boolean; installed: boolean; ready: boolean };

export function Roblox({ close }: { close: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState('');
  const read = () => void invoke<Status>('roblox_status').then(setStatus, (e) => setError(String(e)));
  useEffect(() => {
    read();
    // Studio instaluje się i zapisuje swój plik poza Koordo
    const timer = setInterval(read, 3000);
    return () => clearInterval(timer);
  }, []);
  const run = (command: string, args?: Record<string, string>) => {
    setError('');
    void invoke(command, args).catch((e) => setError(String(e)));
  };
  return (
    <article className="message" data-card="roblox">
      <Avatar name="koordo" color="" />
      <div className="body">
        <header>
          <strong>koordo</strong>
        </header>
        <IntegrationCard>
          <div className="title">
            <Mark service="roblox" />
            Roblox Studio
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>
          {status && !status.supported ? (
            <Row state="failed" text={t('Roblox Studio only runs on Windows and macOS', 'Roblox Studio działa tylko na Windowsie i macOS', 'Roblox Studio solo funciona en Windows y macOS')} />
          ) : status && (
            <>
              <Row state={status.installed ? 'done' : 'wait'} text={status.installed ? t('Studio installed', 'Studio zainstalowane', 'Studio instalado') : t('Install Studio', 'Zainstaluj Studio', 'Instala Studio')}>
                {!status.installed && <Get program="roblox" done={read} />}
              </Row>
              <Row state="wait" text={t('Open Studio and sign in', 'Otwórz Studio i zaloguj się', 'Abre Studio e inicia sesión')}>
                {status.installed && (
                  <button className="action" onClick={() => run('roblox_open')}>
                    {t('Open Studio', 'Otwórz Studio', 'Abrir Studio')}
                  </button>
                )}
              </Row>
              <Row state="wait" text={t('In Studio turn on the MCP server', 'W Studio włącz serwer MCP', 'En Studio activa el servidor MCP')}>
                <button className="action" onClick={() => run('open_url', { url: GUIDE })}>
                  {t('Instructions', 'Instrukcja', 'Instrucciones')}
                </button>
              </Row>
              <small>Assistant → … → Manage MCP Servers → Enable Studio as MCP server</small>
              <Row state="wait" text={status.ready
                ? t('Now switch it on in the MCP window', 'Teraz włącz go w oknie MCP', 'Ahora actívalo en la ventana MCP')
                : t('Waiting for the Studio files…', 'Czekam na pliki Studio…', 'Esperando los archivos de Studio…')} />
              <small>{t('Once it is on, agents can change any game you can open in Studio.', 'Gdy go włączysz, agenci mogą zmieniać każdą grę, którą możesz otworzyć w Studio.', 'Al activarlo, los agentes pueden cambiar cualquier juego que puedas abrir en Studio.')}</small>
            </>
          )}
          {error && <pre>{error}</pre>}
        </IntegrationCard>
      </div>
    </article>
  );
}
