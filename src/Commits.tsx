import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { lang, t } from './i18n.ts';
import { commitDays } from './state.ts';

const DAY = 86_400_000;
const full = (day: string) => new Date(day).toLocaleDateString(lang, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
/** „wczoraj”, „3 dni temu”, a starsze datą. */
const ago = (day: string, today: string) => {
  const days = Math.round((Date.parse(today) - Date.parse(day)) / DAY);
  return days >= 0 && days < 7 ? new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(-days, 'day') : full(day);
};

/** Commity projektu w pustej rozmowie: kwadracik na każdy dzień ostatniego roku i trzy najnowsze opisy. */
export function Commits({ folder }: { folder: string }) {
  const [commits, setCommits] = useState<[string, string][]>([]);
  useEffect(() => {
    let stale = false;
    setCommits([]);
    invoke<[string, string][]>('commits', { folder }).then((found) => !stale && setCommits(found), () => {});
    return () => void (stale = true);
  }, [folder]);
  if (!commits.length) return null;
  const now = new Date();
  const today = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())).toISOString().slice(0, 10);
  const days = commitDays(commits.map(([day]) => day), today);
  const label = `${t('Commits in the last year', 'Commity z ostatniego roku', 'Commits del último año')}: ${days.reduce((sum, d) => sum + d.count, 0)}`;
  return (
    <div className="commits">
      <small>{label}</small>
      <div className="year" role="img" aria-label={label}>
        <div>
          {days.map((d) => <i key={d.day} className={`level-${d.level}`} title={`${full(d.day)}: ${d.count}`} />)}
        </div>
      </div>
      <ul>
        {/* ten sam opis kilka razy z rzędu to jeden wiersz */}
        {commits.filter(([, text], i) => text !== commits[i - 1]?.[1]).slice(0, 3).map(([day, text], i) => (
          <li key={i}>
            <span title={text}>{text}</span>
            <small>{ago(day, today)}</small>
          </li>
        ))}
      </ul>
    </div>
  );
}
