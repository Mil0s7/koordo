// Karta Roblox Studio w oknie MCP: instalacja, otwarcie i włączenie serwera, który jest wbudowany w Studio.
// Nie ma tu logowania w Koordo: użytkownik loguje się w samym Studio, a włączyć serwer też może tylko tam.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { EditorConnection, useConnection } from './EditorConnection.tsx';
import { Avatar } from './Chat.tsx';
import { t } from './i18n.ts';
import { Get } from './Install.tsx';
import { CardHeader, IntegrationCard } from './IntegrationCard.tsx';
import { Mark } from './Mark.tsx';
import { icons, SupabaseStep } from './SupabaseStep.tsx';

const GUIDE = 'https://create.roblox.com/docs/studio/mcp#enable-the-mcp-server-in-studio';

type Status = { supported: boolean; installed: boolean; ready: boolean };

export function Roblox({ folder, enabled, close }: { folder: string; enabled: boolean; close: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState('');
  // połączona sesja znaczy, że Studio jest otwarte i ma włączony serwer MCP
  const { online } = useConnection('roblox', enabled && !!status?.ready);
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
        <CardHeader />
        <IntegrationCard className="supabase-card">
          <div className="title">
            <Mark service="roblox" />
            Roblox Studio
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
              ✕
            </button>
          </div>
          {status && !status.supported ? (
            <SupabaseStep pending icon={icons.alert} title={t('Program', 'Program', 'Programa')} detail={t('Roblox Studio only runs on Windows and macOS', 'Roblox Studio działa tylko na Windowsie i macOS', 'Roblox Studio solo funciona en Windows y macOS')} />
          ) : status && (
            <>
              <SupabaseStep pending={!status.installed} icon={icons.download} title={t('Program', 'Program', 'Programa')} detail={status.installed ? t('Studio installed', 'Studio zainstalowane', 'Studio instalado') : t('Install Studio', 'Zainstaluj Studio', 'Instala Studio')}>
                {!status.installed && <Get program="roblox" done={read} />}
              </SupabaseStep>
              {status.installed && <>
                <SupabaseStep pending={!online} icon={icons.person} title={t('Account', 'Konto', 'Cuenta')} detail={online ? t('Studio is open', 'Studio jest otwarte', 'Studio está abierto') : t('Open Studio and sign in', 'Otwórz Studio i zaloguj się', 'Abre Studio e inicia sesión')}>
                  {!online && <button className="action" onClick={() => run('roblox_open')}>
                    {t('Open Studio', 'Otwórz Studio', 'Abrir Studio')}
                  </button>}
                </SupabaseStep>
                <SupabaseStep pending={!online} icon={icons.bolt} title={t('MCP server in Studio', 'Serwer MCP w Studio', 'Servidor MCP en Studio')}
                  detail={online ? t('Server is on', 'Serwer jest włączony', 'El servidor está activado') : status.ready ? <>
                    {t('Turn it on in Studio:', 'Włącz go w Studio:', 'Actívalo en Studio:')}
                    <br />Assistant → … → Manage MCP Servers → Enable Studio as MCP server
                  </> : t('Waiting for the Studio files…', 'Czekam na pliki Studio…', 'Esperando los archivos de Studio…')}>
                  {!online && status.ready && <button className="action quiet" onClick={() => run('open_url', { url: GUIDE })}>
                    {t('Instructions', 'Instrukcja', 'Instrucciones')}
                  </button>}
                </SupabaseStep>
              </>}
              <EditorConnection folder={folder} editor="roblox" enabled={enabled} ready={status.ready}
                detail={t('Coordinator and Reviewer only read. Programmer can change any game open in Studio.', 'Koordynator i Recenzent tylko czytają. Programista może zmieniać każdą grę otwartą w Studio.', 'Coordinador y Revisor solo leen. Programador puede cambiar cualquier juego abierto en Studio.')} />
            </>
          )}
          {error && <pre>{error}</pre>}
        </IntegrationCard>
      </div>
    </article>
  );
}
