// Karta Roblox Studio w oknie MCP: instalacja, otwarcie i włączenie serwera, który jest wbudowany w Studio.
// Nie ma tu logowania w Koordo: użytkownik loguje się w samym Studio, a serwer włącza Koordo, gdy samo otwiera Studio.
import { invoke } from './invoke.ts';
import { useEffect, useState } from 'react';
import { EditorConnection, useConnection } from './EditorConnection.tsx';
import { Avatar } from './Chat.tsx';
import { t } from './i18n.ts';
import { Rojo } from './Rojo.tsx';
import { Get } from './Install.tsx';
import { CardHeader, IntegrationCard } from './IntegrationCard.tsx';
import { Mark } from './Mark.tsx';
import { icons, SupabaseStep } from './SupabaseStep.tsx';

type Status = { supported: boolean; installed: boolean; ready: boolean; running: boolean; account?: string | null };

export function Roblox({ folder, enabled, close }: { folder: string; enabled: boolean; close: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState('');
  // połączona sesja znaczy, że Studio jest otwarte i ma włączony serwer MCP
  const { connected } = useConnection('roblox', !!status?.ready);
  // okno pojawia się po kilku sekundach; do tego czasu przycisk nie otwiera drugiego
  const [opening, setOpening] = useState(false);
  const open = connected || !!status?.running;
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
                <SupabaseStep pending={!status.account && !connected} icon={icons.person} title={t('Account', 'Konto', 'Cuenta')} detail={status.account ? `${t('Signed in as', 'Zalogowano jako', 'Sesión iniciada como')} ${status.account}` : connected ? t('Studio is open', 'Studio jest otwarte', 'Studio está abierto') : open ? t('Studio is open. Sign in there if it asks.', 'Studio jest otwarte. Zaloguj się w nim, jeśli o to poprosi.', 'Studio está abierto. Inicia sesión allí si te lo pide.') : t('Open Studio and sign in', 'Otwórz Studio i zaloguj się', 'Abre Studio e inicia sesión')}>
                  {!open && <button className={opening ? 'action spinning' : 'action'} aria-busy={opening} disabled={opening} onClick={() => {
                    setError('');
                    setOpening(true);
                    void invoke('roblox_open', { folder, mcp: enabled }).catch((e) => (setOpening(false), setError(String(e))));
                  }}>
                    {t('Open Studio', 'Otwórz Studio', 'Abrir Studio')}
                  </button>}
                </SupabaseStep>
                <SupabaseStep pending={!connected} icon={icons.bolt} title={t('MCP server in Studio', 'Serwer MCP w Studio', 'Servidor MCP en Studio')}
                  detail={connected ? t('Server is on', 'Serwer jest włączony', 'El servidor está activado') : !status.ready ? t('Waiting for the Studio files…', 'Czekam na pliki Studio…', 'Esperando los archivos de Studio…')
                    : !enabled ? t('Turn on MCP below', 'Włącz MCP poniżej', 'Activa MCP abajo')
                    : !open ? t('Koordo turns it on when it opens Studio', 'Koordo włączy go, otwierając Studio', 'Koordo lo activa al abrir Studio')
                    : t('Connecting… If it takes long, click “MCP off” in the bottom-right corner of Studio.', 'Łączę… Jeśli to trwa długo, kliknij „MCP off” w prawym dolnym rogu Studio.', 'Conectando… Si tarda, haz clic en «MCP off» en la esquina inferior derecha de Studio.')} />
              </>}
              {status.installed && <Rojo key={folder} folder={folder} />}
              {status.ready && <EditorConnection folder={folder} editor="roblox" enabled={enabled} />}
            </>
          )}
          {error && <pre>{error}</pre>}
        </IntegrationCard>
      </div>
    </article>
  );
}
