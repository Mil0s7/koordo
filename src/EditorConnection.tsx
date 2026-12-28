import { invoke } from '@tauri-apps/api/core';
import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { editorTitle, type Editor } from './editors.ts';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';
import { icons, SupabaseStep } from './SupabaseStep.tsx';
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
const monitors = { roblox: monitor('roblox'), blender: monitor('blender') };

export function useConnection(editor: Editor, enabled: boolean) {
  const source = monitors[editor];
  const state = useSyncExternalStore(source.subscribe, source.snapshot);
  useEffect(() => enabled ? source.start() : undefined, [source, enabled]);
  const online = !!state.names?.length;
  const label = !enabled ? t('Access off', 'Dostęp wyłączony', 'Acceso desactivado')
    : state.error ? t('Connection error', 'Błąd połączenia', 'Error de conexión')
    : !state.names ? t('Checking…', 'Sprawdzam…', 'Comprobando…')
    : online ? state.names.join(', ')
    : editor === 'roblox' ? t('No Studio sessions', 'Brak sesji Studio', 'Sin sesiones de Studio')
    : t('Blender offline', 'Blender nie odpowiada', 'Blender sin conexión');
  return { ...state, label, check: source.check, online, status: !enabled ? 'off' : state.error ? 'error' : online ? 'online' : 'waiting' };
}

export function EditorRow({ editor, enabled, open }: { editor: Editor; enabled: boolean; open: () => void }) {
  const { status, label, error } = useConnection(editor, enabled);
  return <button className="mcp editor-row" onClick={open} title={error || label}>
    <span className="service"><Mark service={editor} /><i className="editor-dot" data-state={status} /></span>
    <span className="who"><b>{editorTitle[editor]}</b><small>{label}</small></span>
    <span className="act launch" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M4.5 3l9 5-9 5z" /></svg></span>
  </button>;
}

export function editorAccess(folder: string, editor: Editor, enabled: boolean) {
  window.dispatchEvent(new CustomEvent('editor-access', { detail: { folder, editor, enabled } }));
  window.dispatchEvent(new Event('project-changed'));
}

export function EditorConnection({ folder, editor, enabled, ready, detail }: { folder: string; editor: Editor; enabled: boolean; ready: boolean; detail: ReactNode }) {
  const { status, label, error, checking, check, online } = useConnection(editor, enabled && ready);
  // włączony dostęp da się odebrać także wtedy, gdy edytor zniknął z komputera
  if (!ready && !enabled) return null;
  const title = t('Agent access', 'Dostęp agentów', 'Acceso de agentes');
  return <div className="editor-connection">
    <SupabaseStep pending={!enabled} icon={icons.shield} title={title} detail={detail}>
      <input type="checkbox" role="switch" aria-label={title} checked={enabled} onChange={(e) => editorAccess(folder, editor, e.target.checked)} />
    </SupabaseStep>
    {enabled && ready && <>
      <div className="editor-status">
        <span role="status"><i className="editor-dot" data-state={status} />{online && t('Connected · ', 'Połączono · ', 'Conectado · ')}{label}</span>
        {!online && <button className="action quiet" disabled={checking} onClick={check}>
          {checking ? t('Checking…', 'Sprawdzam…', 'Comprobando…') : t('Check connection', 'Sprawdź połączenie', 'Comprobar conexión')}
        </button>}
      </div>
      {error && <pre>{error}</pre>}
    </>}
  </div>;
}
