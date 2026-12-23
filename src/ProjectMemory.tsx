import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { t } from './i18n.ts';
import { memoryBusy, syncMemory } from './memory.ts';
import type { Project } from './state.ts';

const filenames: Record<string,string> = { general:'STATUS.md', ideas:'IDEAS.md', build:'PROGRESS.md', decisions:'DECISIONS.md' };
type Props = {
  project: Project;
  /** kanał otwartej rozmowy; pamięć ma jedną dla całego projektu */
  channel: string;
  visible: boolean;
  update: (folder: string, change: (p: Project) => Project) => void;
};

export function ProjectMemory({project, channel, visible, update}: Props) {
  const {config:{folder}, notes, memory} = project;
  const enabled = !!memory?.enabled;
  const busy = memoryBusy(project);
  const [error,setError] = useState('');
  const [preview,setPreview] = useState('');
  const running = useRef(false);
  const [retry, refresh] = useState(0);
  const prefer = useRef<Pick<Project,'notes'|'memory'> | null>(null);

  useEffect(()=>{
    if (!memory?.enabled) { setPreview(''); setError(''); return; }
    if (busy) return;
    let cancelled = false;
    async function sync() {
      if (running.current || cancelled) return;
      running.current = true;
      const preferFiles = prefer.current?.notes===notes && prefer.current.memory===memory;
      prefer.current = null;
      try {
        const result = await syncMemory(invoke,project,preferFiles,()=>!cancelled);
        if (cancelled || !result) return;
        const {docs} = result;
        if (JSON.stringify([notes,memory]) !== JSON.stringify([result.notes,result.memory])) {
          update(folder,p=>p.notes===notes && p.memory===memory ? {...p,notes:result.notes,memory:result.memory} : p);
        }
        setPreview((result.memory.lastStatus || docs.status.replace(/^<!-- koordo:memory -->\s*/, '')).replace(/^<!-- koordo:status --> /,'').slice(0,320));
        setError('');
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      } finally { running.current = false; }
    }
    const timer = window.setTimeout(sync,250);
    const interval = window.setInterval(sync,10000);
    window.addEventListener('focus',sync);
    return ()=>{ cancelled=true; clearTimeout(timer); clearInterval(interval); window.removeEventListener('focus',sync); };
  },[folder,notes,memory,busy,retry,update]);

  if (!visible) return null;
  return <details className="project-memory">
    <summary>Memory Keeper <b>{!enabled ? t('Off','Wył.','No') : error ? '⚠' : busy ? '…' : preview ? '✓' : '…'}</b></summary>
    {enabled ? <>
      <strong>{filenames[channel]}</strong>
      {error ? <p role="alert">{error==='conflict' ? t('Conflict. Check both versions before retrying.', 'Konflikt. Sprawdź obie wersje przed ponowieniem.', 'Conflicto. Revisa ambas versiones antes de reintentar.') : error}</p> :
        busy ? <p>{t('Sync after work finishes','Synchronizacja po zakończeniu pracy','Se sincronizará al terminar')}</p> :
        channel==='general' && <p>{preview}</p>}
      <button disabled={busy} onClick={()=>refresh(x=>x+1)}>{t('Sync now','Synchronizuj','Sincronizar')}</button>
      {error==='conflict' && <button disabled={busy} onClick={()=>{prefer.current={notes,memory}; refresh(x=>x+1);}}>
        {t('Discard conflicting channel edits','Odrzuć sprzeczne zmiany w kanałach','Descartar cambios en conflicto en canales')}</button>}
    </> : <p>{t('Sync four channels with Markdown files in this folder. Agents get excerpts including AGENTS.md. Chat stays out.',
      'Synchronizuj cztery kanały z plikami Markdown w tym folderze. Agenci dostaną fragmenty plików, w tym AGENTS.md. Bez historii czatu.',
      'Sincroniza cuatro canales con archivos Markdown en esta carpeta. Los agentes reciben extractos, incluido AGENTS.md. Sin historial del chat.')}</p>}
    <button onClick={()=>{prefer.current=null; update(folder,p=>({...p,memory:{links:[],...p.memory,enabled:!enabled}}));}}>
      {enabled ? t('Disable','Wyłącz','Desactivar') : t('Enable here','Włącz w projekcie','Activar aquí')}</button>
  </details>;
}
