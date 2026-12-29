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

type Status = { supported: boolean; installed: boolean; ready: boolean; running: boolean; account?: string | null };

export function Roblox({ folder, enabled, close }: { folder: string; enabled: boolean; close: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState('');
  // połączona sesja znaczy, że Studio jest otwarte i ma włączony serwer MCP
  const { online } = useConnection('roblox', !!status?.ready);
  // okno pojawia się po kilku sekundach; do tego czasu przycisk nie otwiera drugiego
  const [opening, setOpening] = useState(false);
  const open = online || !!status?.running;
  useEffect(() => {
    if (!opening) return;
    if (open) return setOpening(false);
    const timer = setTimeout(() => setOpening(false), 20000);
    return () => clearTimeout(timer);
  }, [opening, open]);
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
                <SupabaseStep pending={!status.account && !online} icon={icons.person} title={t('Account', 'Konto', 'Cuenta')} detail={status.account ? `${t('Signed in as', 'Zalogowano jako', 'Sesión iniciada como')} ${status.account}` : online ? t('Studio is open', 'Studio jest otwarte', 'Studio está abierto') : open ? t('Studio is open. Sign in there if it asks.', 'Studio jest otwarte. Zaloguj się w nim, jeśli o to poprosi.', 'Studio está abierto. Inicia sesión allí si te lo pide.') : t('Open Studio and sign in', 'Otwórz Studio i zaloguj się', 'Abre Studio e inicia sesión')}>
                  {!open && <button className={opening ? 'action spinning' : 'action'} aria-busy={opening} disabled={opening} onClick={() => {
                    setError('');
                    setOpening(true);
                    void invoke('roblox_open').catch((e) => (setOpening(false), setError(String(e))));
                  }}>
                    {t('Open Studio', 'Otwórz Studio', 'Abrir Studio')}
                  </button>}
                </SupabaseStep>
                <SupabaseStep pending={!online} icon={icons.bolt} title={t('MCP server in Studio', 'Serwer MCP w Studio', 'Servidor MCP en Studio')}
                  detail={online ? t('Server is on', 'Serwer jest włączony', 'El servidor está activado') : status.ready ? !open ? t('Open Studio to turn it on', 'Otwórz Studio, żeby go włączyć', 'Abre Studio para activarlo') : <>
                    {t('Studio is open but has not connected to Koordo. Turn the server on:', 'Studio jest otwarte, ale nie połączyło się z Koordo. Włącz serwer:', 'Studio está abierto, pero no se ha conectado a Koordo. Activa el servidor:')}
                    <br />1. {t('Open a place, such as Baseplate.', 'Otwórz miejsce, np. Baseplate.', 'Abre un lugar, como Baseplate.')}
                    <br />2. {t('In the Assistant panel choose', 'W panelu Assistant wybierz', 'En el panel Assistant elige')} … → Manage MCP Servers.
                    <br />3. {t('Turn on', 'Włącz', 'Activa')} Enable Studio as MCP server.
                  </> : t('Waiting for the Studio files…', 'Czekam na pliki Studio…', 'Esperando los archivos de Studio…')}>
                  {!online && open && status.ready && <button className="action quiet" onClick={() => run('open_url', { url: GUIDE })}>
                    {t('Instructions', 'Instrukcja', 'Instrucciones')}
                  </button>}
                </SupabaseStep>
              </>}
              {status.ready && <EditorConnection folder={folder} editor="roblox" enabled={enabled} />}
            </>
          )}
          {error && <pre>{error}</pre>}
        </IntegrationCard>
      </div>
    </article>
  );
}
