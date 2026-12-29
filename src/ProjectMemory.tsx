import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { t } from './i18n.ts';
import { memoryBusy, syncMemory } from './memory.ts';
import type { Project } from './state.ts';

type Props = {
  project: Project;
  visible: boolean;
  update: (folder: string, change: (p: Project) => Project) => void;
};

export function ProjectMemory({project, visible, update}: Props) {
  const {config:{folder}, notes, memory} = project;
  const enabled = !!memory?.enabled;
  const busy = memoryBusy(project);
  const [error,setError] = useState('');
  const running = useRef(false);
  const [retry, refresh] = useState(0);
  const prefer = useRef<Pick<Project,'notes'|'memory'> | null>(null);

  useEffect(()=>{
    if (!memory?.enabled) { setError(''); return; }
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
        if (JSON.stringify([notes,memory]) !== JSON.stringify([result.notes,result.memory])) {
          update(folder,p=>p.notes===notes && p.memory===memory ? {...p,notes:result.notes,memory:result.memory} : p);
        }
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

  // „Synchronizuj teraz” z menu projektu
  useEffect(()=>{
    const now = (e: Event) => { if ((e as CustomEvent<string>).detail===folder) refresh(x=>x+1); };
    window.addEventListener('memory-sync',now);
    return ()=>window.removeEventListener('memory-sync',now);
  },[folder]);

  // włącza się w menu projektu; pod kanałami widać tylko to, co wymaga decyzji
  if (!visible || !enabled || !error) return null;
  return <div className="project-memory">
    <b>⚠ {t('Project memory','Pamięć projektu','Memoria del proyecto')}</b>
    <p role="alert">{error==='conflict' ? t('Conflict. Check both versions before retrying.', 'Konflikt. Sprawdź obie wersje przed ponowieniem.', 'Conflicto. Revisa ambas versiones antes de reintentar.') : error}</p>
    <button disabled={busy} onClick={()=>refresh(x=>x+1)}>{t('Sync now','Synchronizuj teraz','Sincronizar ahora')}</button>
    {error==='conflict' && <button disabled={busy} onClick={()=>{prefer.current={notes,memory}; refresh(x=>x+1);}}>
      {t('Discard conflicting channel edits','Odrzuć sprzeczne zmiany w kanałach','Descartar cambios en conflicto en canales')}</button>}
  </div>;
}
