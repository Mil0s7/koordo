import { invoke } from '@tauri-apps/api/core';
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
const monitors = { roblox: monitor('roblox'), blender: monitor('blender') };

function useConnection(editor: Editor, enabled: boolean) {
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

export function EditorConnection({ folder, editor, enabled, ready }: { folder: string; editor: Editor; enabled: boolean; ready: boolean }) {
  const { status, label, error, checking, check, online } = useConnection(editor, enabled && ready);
  return <div className="editor-connection">
    <label>
      {t('Agent access in this project', 'Dostęp agentów w projekcie', 'Acceso de agentes al proyecto')}
      <input type="checkbox" role="switch" checked={enabled} disabled={!ready && !enabled}
        onChange={(e) => editorAccess(folder, editor, e.target.checked)} />
    </label>
    <small>{t('Coordinator and Reviewer can inspect. Programmer can edit and delete.', 'Koordynator i Recenzent mogą czytać. Programista może edytować i usuwać.', 'Coordinador y Revisor pueden leer. Programador puede editar y eliminar.')}</small>
    {enabled && ready && <>
      <div role="status"><i className="editor-dot" data-state={status} />{online && t('Connected · ', 'Połączono · ', 'Conectado · ')}{label}</div>
      {error && <pre>{error}</pre>}
      <button className="action quiet" disabled={checking} onClick={check}>
        {checking ? t('Checking…', 'Sprawdzam…', 'Comprobando…') : t('Check connection', 'Sprawdź połączenie', 'Comprobar conexión')}
      </button>
    </>}
  </div>;
}
