// Karta Roblox Studio w oknie MCP: instalacja, otwarcie i włączenie serwera, który jest wbudowany w Studio.
// Nie ma tu logowania w Koordo: użytkownik loguje się w samym Studio, a włączyć serwer też może tylko tam.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { Avatar } from './Chat.tsx';
import { t } from './i18n.ts';
import { Get } from './Install.tsx';
import { CardHeader, IntegrationCard } from './IntegrationCard.tsx';
import { Mark } from './Mark.tsx';
import { icons, SupabaseStep } from './SupabaseStep.tsx';

const GUIDE = 'https://create.roblox.com/docs/studio/mcp#enable-the-mcp-server-in-studio';

type Status = { supported: boolean; installed: boolean; ready: boolean };

export function Roblox({ close }: { close: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const [sessions, setSessions] = useState<number>();
  const check = async () => {
    setChecking(true);
    setSessions(undefined);
    setError('');
    try {
      setSessions(await invoke<number>('roblox_check'));
    } catch (e) {
      setError(String(e));
    } finally {
      setChecking(false);
    }
  };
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
              <SupabaseStep pending icon={icons.person} title={t('Account', 'Konto', 'Cuenta')} detail={t('Open Studio and sign in', 'Otwórz Studio i zaloguj się', 'Abre Studio e inicia sesión')}>
                {status.installed && (
                  <button className="action" onClick={() => run('roblox_open')}>
                    {t('Open Studio', 'Otwórz Studio', 'Abrir Studio')}
                  </button>
                )}
              </SupabaseStep>
              <SupabaseStep pending={!sessions || !status.ready} icon={icons.bolt} title={t('Agent access', 'Dostęp agentów', 'Acceso de agentes')}
                detail={<>
                  {status.ready
                    ? t('Turn on the MCP server in Studio:', 'Włącz serwer MCP w Studio:', 'Activa el servidor MCP en Studio:')
                    : t('Waiting for the Studio files… Then turn on the MCP server:', 'Czekam na pliki Studio… Potem włącz serwer MCP:', 'Esperando los archivos de Studio… Después activa el servidor MCP:')}
                  <br />Assistant → … → Manage MCP Servers → Enable Studio as MCP server
                  {status.ready && sessions !== undefined && <div role="status">{sessions === 0
                    ? t('MCP responded, but no Studio session is connected.', 'MCP odpowiada, ale nie ma połączonej sesji Studio.', 'MCP responde, pero no hay sesiones de Studio conectadas.')
                    : t(`Connected Studio sessions: ${sessions}`, `Połączone sesje Studio: ${sessions}`, `Sesiones de Studio conectadas: ${sessions}`)}</div>}
                </>}>
                {status.ready && <button className="action" disabled={checking} onClick={check}>
                  {checking ? t('Checking…', 'Sprawdzam…', 'Comprobando…') : t('Check connection', 'Sprawdź połączenie', 'Comprobar conexión')}
                </button>}
                <button className="action quiet" onClick={() => run('open_url', { url: GUIDE })}>
                  {t('Instructions', 'Instrukcja', 'Instrucciones')}
                </button>
              </SupabaseStep>
              <p className="gcloud-warning">{t('Once it is on, agents can change any game you can open in Studio.', 'Gdy go włączysz, agenci mogą zmieniać każdą grę, którą możesz otworzyć w Studio.', 'Al activarlo, los agentes pueden cambiar cualquier juego que puedas abrir en Studio.')}</p>
            </>
          )}
          {error && <pre>{error}</pre>}
        </IntegrationCard>
      </div>
    </article>
  );
}
