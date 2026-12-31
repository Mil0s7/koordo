import { invoke } from '@tauri-apps/api/core';
import { invoke as invokeTracked } from './invoke.ts';
import { useEffect, useSyncExternalStore } from 'react';
import { editorTitle, type Editor } from './editors.ts';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';
import { web } from './web.ts';

type State = { checking: boolean; names?: string[]; error?: string };

// Karta i pasek projektu współdzielą jeden pomiar. Nie otwieramy edytora podczas sprawdzania.
function monitor(editor: Editor) {
  let state: State = { checking: false };
  const listeners = new Set<() => void>();
  const publish = (next: State) => {
    state = next;
    listeners.forEach((notify) => notify());
  };
  let active = 0;
  let timer: ReturnType<typeof setTimeout>;
  const check = async () => {
    if (state.checking || web) return;
    clearTimeout(timer);
    publish({ ...state, checking: true });
    try {
      const names = await invoke<string[]>('editor_check', { editor });
      publish({ checking: false, names });
    } catch (e) {
      publish({ checking: false, error: String(e) });
    }
    if (active) timer = setTimeout(check, state.error ? 20000 : 12000);
  };
  return {
    check,
    snapshot: () => state,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => { listeners.delete(notify); };
    },
    start() {
      if (++active === 1) void check();
      return () => {
        if (--active === 0) {
          clearTimeout(timer);
          if (!state.checking) publish({ checking: false });
        }
      };
    },
  };
}
const monitors = { roblox: monitor('roblox'), blender: monitor('blender'), comfyui: monitor('comfyui') };

// The project row and the card share one launch, even when the card remounts.
let launchState = { opening: false, error: '' };
const launchListeners = new Set<() => void>();
function publishLaunch(opening: boolean, error = '') {
  launchState = { opening, error };
  launchListeners.forEach(notify => notify());
}
export function useBlenderLaunch() {
  return useSyncExternalStore(notify => {
    launchListeners.add(notify);
    return () => { launchListeners.delete(notify); };
  }, () => launchState);
}
export async function launchBlender() {
  if (launchState.opening) return;
  publishLaunch(true);
  try {
    const status = await invokeTracked<{ installed: boolean; ready: boolean }>('blender_status');
    if (status.installed && status.ready) {
      await invokeTracked('blender_open');
      await monitors.blender.check();
    }
    publishLaunch(false);
  } catch (e) {
    publishLaunch(false, String(e));
  }
}

export function useConnection(editor: Editor, enabled: boolean) {
  const source = monitors[editor];
  const state = useSyncExternalStore(source.subscribe, source.snapshot);
  useEffect(() => enabled ? source.start() : undefined, [source, enabled]);
  // Studio na stronie startowej jest połączone, ale bez gry agent nie ma czego zmieniać
  const connected = !!state.names?.length;
  const names = state.names?.filter(Boolean) ?? [];
  const online = names.length > 0;
  const { opening } = useBlenderLaunch();
  const starting = editor === 'blender' && enabled && opening && !online;
  const label = !enabled ? t('Access off', 'Dostęp wyłączony', 'Acceso desactivado')
    : starting ? t('Opening…', 'Otwieram…', 'Abriendo…')
    : state.error ? t('Connection error', 'Błąd połączenia', 'Error de conexión')
    : !state.names ? t('Checking…', 'Sprawdzam…', 'Comprobando…')
    : online ? names.join(', ')
    : connected ? t('Open a game in Studio', 'Otwórz grę w Studio', 'Abre un juego en Studio')
    : editor === 'roblox' ? t('Waiting for Studio', 'Czekam na Studio', 'Esperando a Studio')
    : editor === 'comfyui' ? t('ComfyUI is not running', 'ComfyUI nie działa', 'ComfyUI no está en marcha')
    : t('Blender offline', 'Blender nie odpowiada', 'Blender sin conexión');
  return { ...state, label, starting, check: source.check, connected, online, status: !enabled ? 'off' : state.error ? 'error' : online ? 'online' : 'waiting' };
}

export function EditorRow({ editor, enabled, open }: { editor: Editor; enabled: boolean; open: () => void }) {
  const { status, label, error, online, starting } = useConnection(editor, enabled);
  const launch = editor === 'blender' && enabled && !online;
  const activate = () => {
    if (starting) return;
    if (launch) void launchBlender();
    open();
  };
  return <button className="mcp editor-row" onClick={activate} aria-disabled={starting} aria-busy={starting} title={launch ? t('Open Blender', 'Otwórz Blendera', 'Abrir Blender') : error || label}>
    <span className="service"><Mark service={editor} /><i className="editor-dot" data-state={status} /></span>
    <span className="who"><b>{editorTitle[editor]}</b><small>{label}</small></span>
    <span className="act launch" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M4.5 3l9 5-9 5z" /></svg></span>
  </button>;
}

export function editorAccess(folder: string, editor: Editor, enabled: boolean) {
  window.dispatchEvent(new CustomEvent('editor-access', { detail: { folder, editor, enabled } }));
  window.dispatchEvent(new Event('project-changed'));
}

/** Co dostają agenci po włączeniu MCP; widać to, zanim je włączysz. */
export const editorNote = (editor: Editor) => editor === 'roblox'
  ? t('Coordinator and Reviewer only read. Programmer can change any game open in Studio. Studio may also share prompts with Roblox (“Data access” in its MCP settings).', 'Koordynator i Recenzent tylko czytają. Programista może zmieniać każdą grę otwartą w Studio. Studio może też udostępniać polecenia Robloxowi („Data access” w jego ustawieniach MCP).', 'Coordinador y Revisor solo leen. Programador puede cambiar cualquier juego abierto en Studio. Studio también puede compartir las instrucciones con Roblox («Data access» en sus ajustes de MCP).')
  : editor === 'comfyui'
  ? t('Coordinator and Reviewer get no access. Programmer generates images and video on your graphics card. Models can take tens of GB, so agents should ask before downloading them.', 'Koordynator i Recenzent nie mają dostępu. Programista generuje obrazy i wideo na Twojej karcie graficznej. Modele potrafią zająć dziesiątki GB, więc agenci mają pytać przed ich pobraniem.', 'Coordinador y Revisor no tienen acceso. Programador genera imágenes y vídeo en tu tarjeta gráfica. Los modelos pueden ocupar decenas de GB, así que los agentes deben preguntar antes de descargarlos.')
  : t('Coordinator and Reviewer only read. Programmer runs Python scripts in Blender with access to your files. Save your scene first.', 'Koordynator i Recenzent tylko czytają. Programista uruchamia w Blenderze skrypty Pythona z dostępem do Twoich plików. Najpierw zapisz scenę.', 'Coordinador y Revisor solo leen. Programador ejecuta scripts de Python en Blender con acceso a tus archivos. Guarda antes tu escena.');

/** Stan pod krokami karty. Wyłącza się na liście MCP, a tu można tylko włączyć. */
export function EditorConnection({ folder, editor, enabled }: { folder: string; editor: Editor; enabled: boolean }) {
  const { status, label, error, checking, check, online } = useConnection(editor, enabled);
  return <div className="editor-connection">
    <div className="editor-status">
      <span role="status"><i className="editor-dot" data-state={status} />{!enabled
        ? t('MCP is off in this project', 'MCP jest wyłączone w tym projekcie', 'MCP está desactivado en este proyecto')
        : <>{online && t('Connected · ', 'Połączono · ', 'Conectado · ')}{label}</>}</span>
      {!enabled ? <button className="action" onClick={() => editorAccess(folder, editor, true)}>{t('Turn on MCP', 'Włącz MCP', 'Activar MCP')}</button>
        : error && <button className="action quiet" disabled={checking} onClick={check}>{t('Try again', 'Ponów', 'Reintentar')}</button>}
    </div>
    {!enabled && <p className="gcloud-warning">{editorNote(editor)}</p>}
    {error && <pre>{error}</pre>}
  </div>;
}
