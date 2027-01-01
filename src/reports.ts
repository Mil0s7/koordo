// Zgoda na raporty o błędach i błędy samego okna. Co wolno wysłać, pilnuje reports.rs.
import { invoke } from '@tauri-apps/api/core';

import { account, subscribe } from './diagnostics.ts';
const key = () => 'koordo.reports.' + account().owner;
/** `undefined`: jeszcze nie zapytaliśmy. */
export const consent = (): boolean | undefined => account().tester ? ({ on: true, off: false })[localStorage.getItem(key()) ?? ''] : undefined;

let last: string | undefined;
function sync() {
  const allowed = consent() ? account().owner : '';
  if (allowed === last) return;
  last = allowed;
  void invoke('reports_allow', { on: !!allowed, version: account().version }).catch(() => { last = undefined; });
}
export function setConsent(on: boolean) {
  if (!account().tester) return;
  localStorage.setItem(key(), on ? 'on' : 'off');
  sync();
}

/** Czy ta wersja w ogóle ma dokąd wysyłać. */
export const available = () => invoke<boolean>('reports_ready').catch(() => false);

/** Miejsca w plikach Koordo ze śladu błędu, bez ścieżek i treści. */
export const framesOf = (stack = ''): string[] => [...stack.matchAll(/([\w.-]+\.js):(\d+):(\d+)/g)].slice(0, 3).map((m) => m[0]);

export function reportWindow(error: unknown) {
  // odrzucone polecenia to zwykłe napisy, które okno i tak pokazuje
  if (consent() && error instanceof Error) void invoke('report_window', { name: error.name, frames: framesOf(error.stack) }).catch(() => {});
}

export function startReports() {
  last = 'initial';
  subscribe(sync);
  sync();
  window.addEventListener('error', (e) => reportWindow(e.error));
  window.addEventListener('unhandledrejection', (e) => reportWindow(e.reason));
}
