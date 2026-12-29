import type { ReactNode } from 'react';

export const icons = {
  download: 'M10 3v9m-4-4 4 4 4-4M4 16h12',
  upload: 'M10 12V3m-4 4 4-4 4 4M4 16h12',
  person: 'M10 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM3.5 17a6.5 6.5 0 0 1 13 0',
  folder: 'M3 5h5l2 2h7v9H3z',
  bolt: 'M11 3 5 11h4l-1 6 6-8h-4z',
  plus: 'M10 4v12M4 10h12',
  key: 'M7 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm2.2-5.2L16 4m-3 3 2 2',
  shield: 'M10 3 4 5v5c0 3.5 2.5 6 6 7 3.5-1 6-3.5 6-7V5Z',
  clock: 'M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm0-11v4l2.5 1.5',
  alert: 'M10 8v4m0 2.5v.01M10 3 2.5 16.5h15Z',
};

export function SupabaseStep({ title, detail, pending, icon, check, children }: {
  title: ReactNode; detail?: ReactNode; pending?: boolean; icon?: string; /** pole wyboru zamiast ikony */ check?: ReactNode; children?: ReactNode;
}) {
  return (
    <div className={pending ? 'supabase-step pending' : 'supabase-step'}>
      {check ?? <span className="supabase-status" aria-hidden="true">
        <svg viewBox="0 0 20 20">
          {pending && icon ? <path d={icon} /> : pending ? <><rect x="2" y="4" width="16" height="12" rx="2" /><path d="m3 5 7 6 7-6" /></> : <path d="m4 10 4 4 8-8" />}
        </svg>
      </span>}
      <div className="supabase-info">
        <b>{title}</b>
        {detail && <span>{detail}</span>}
      </div>
      <div className="supabase-controls">{children}</div>
    </div>
  );
}
