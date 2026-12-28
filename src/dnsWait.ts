import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef } from 'react';
import * as s from './state.ts';
import type { SetCard, Update } from './useWork.ts';
import { web } from './web.ts';

// w localStorage, bo między zatwierdzeniem a działającym rekordem okno mogło się przeładować
const KEY = 'dns-wait';
const all = (): Record<string, s.DnsWait> => JSON.parse(localStorage.getItem(KEY) ?? '{}');
const keep = (folder: string, wait?: s.DnsWait) => {
  const { [folder]: _, ...rest } = all();
  localStorage.setItem(KEY, JSON.stringify(wait ? { ...rest, [folder]: wait } : rest));
};

/** `show`: pokaż kartę Resend, gdy są rekordy do zatwierdzenia. Agent zaczął ustawiać domenę: gdy jej rekordy zadziałają, pójdzie dalej bez Twojej wiadomości. */
export const awaitDns = (folder: string, agent: string, show: boolean) => keep(folder, { agent, since: Date.now(), pending: [], show });

/** Sprawdza rekordy także przy zamkniętej karcie i w innym projekcie. */
export function useDnsWait(update: Update, card: SetCard) {
  const open = useRef(card);
  open.current = card;
  useEffect(() => {
    if (web) return;
    let asking = false;
    const timer = setInterval(async () => {
      if (asking) return;
      asking = true;
      for (const folder of Object.keys(all())) {
        // bez sieci albo po wylogowaniu pytamy dalej, aż minie czas
        const domains = await invoke<{ id: string; name: string; verified: boolean }[]>('smtp_domains', { folder }).catch(() => undefined);
        const wait = all()[folder];
        if (!wait) continue;
        const { ready, next } = s.dnsStep(wait, domains, Date.now());
        const show = !!next?.show && next.pending.length > 0;
        keep(folder, next && { ...next, show: next.show && !show });
        if (show) open.current(folder, 'resend', true);
        if (ready) update(folder, (p) => s.dnsReady(p, wait.agent, ready, Date.now()));
      }
      asking = false;
    }, 15_000);
    return () => clearInterval(timer);
  }, [update]);
}
