import { invoke } from './invoke.ts';
import { useEffect, useRef } from 'react';
import * as s from './state.ts';
import type { SetCard } from './useWork.ts';
import { web } from './web.ts';

// w localStorage, żeby po ponownym uruchomieniu pokazać też błędy, które wpadły przy zamkniętym programie
const KEY = 'sentry-watch';
const all = (): Record<string, s.SentryWatch> => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}');
  } catch {
    return {};
  }
};

const keep = (folder: string, watch: s.SentryWatch) => localStorage.setItem(KEY, JSON.stringify({ ...all(), [folder]: watch }));

/** Projekty, w których karta Sentry ma po otwarciu sama kliknąć „Sprawdź”. */
export const lookAsked = new Set<string>();
/** Zespół naprawia błędy z karty; otwarcie jej od nowa zgubiłoby ten stan, więc czekamy. */
export const fixingIn = new Set<string>();
/** Błędy pokazane na czacie. Dopiero karta je odhacza, więc nieobejrzane wrócą po ponownym uruchomieniu. */
export const sentrySeen = (folder: string, issues: s.SentryIssue[]) => keep(folder, s.sentryStep(all()[folder], issues, Date.now()).watch);

/** Nowy błąd w Sentry otwiera kartę, a ona sprawdza i pisze na czat tak samo, jak po Twoim kliknięciu. */
export function useSentryWatch(folders: string[], card: SetCard) {
  const open = useRef(card);
  open.current = card;
  const list = JSON.stringify(folders);
  useEffect(() => {
    if (web) return;
    let gone = false;
    let timer = 0;
    // bez Sentry, logowania albo sieci pytamy rzadziej: odczyt tokenu uruchamia CLI Sentry
    const later = new Map<string, number>();
    const poll = async () => {
      // ponytail: projekty po kolei; przy kilkunastu z Sentry warto by to zrównoleglić
      for (const folder of JSON.parse(list) as string[]) {
        if (gone) return;
        if (lookAsked.has(folder) || fixingIn.has(folder) || (later.get(folder) ?? 0) > Date.now()) continue;
        try {
          const issues = await invoke<s.SentryIssue[] | null>('sentry_issues', { folder, background: true });
          if (gone) return;
          if (issues === null) {
            later.set(folder, Date.now() + 5 * 60_000);
            continue;
          }
          // w czasie pytania mogło ruszyć „Napraw”
          if (fixingIn.has(folder)) continue;
          const { watch, fresh } = s.sentryStep(all()[folder], issues, Date.now());
          if (fresh.length) {
            lookAsked.add(folder);
            open.current(folder, 'sentry', true);
          } else keep(folder, watch);
        } catch {
          later.set(folder, Date.now() + 5 * 60_000);
        }
      }
      if (!gone) timer = window.setTimeout(poll, 30_000);
    };
    void poll();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [list]);
}
