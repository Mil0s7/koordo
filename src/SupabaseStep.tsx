import type { ReactNode } from 'react';

export function SupabaseStep({ title, detail, pending, children }: {
  title: string; detail?: ReactNode; pending?: boolean; children: ReactNode;
}) {
  return (
    <div className={pending ? 'supabase-step pending' : 'supabase-step'}>
      <span className="supabase-status" aria-hidden="true">
        <svg viewBox="0 0 20 20">
          {pending ? <><rect x="2" y="4" width="16" height="12" rx="2" /><path d="m3 5 7 6 7-6" /></> : <path d="m4 10 4 4 8-8" />}
        </svg>
      </span>
      <div className="supabase-info">
        <b>{title}</b>
        {detail && <span>{detail}</span>}
      </div>
      <div className="supabase-controls">{children}</div>
    </div>
  );
}
