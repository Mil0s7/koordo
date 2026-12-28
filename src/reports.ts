// Zgoda na raporty o błędach i błędy samego okna. Co wolno wysłać, pilnuje reports.rs.
import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';

const KEY = 'koordo.reports';
/** `undefined`: jeszcze nie zapytaliśmy. */
export const consent = (): boolean | undefined => ({ on: true, off: false })[localStorage.getItem(KEY) ?? ''];

const tell = (on: boolean) => getVersion().then((version) => invoke('reports_allow', { on, version }));
export function setConsent(on: boolean) {
  localStorage.setItem(KEY, on ? 'on' : 'off');
  void tell(on).catch(() => {});
}

/** Czy ta wersja w ogóle ma dokąd wysyłać. */
export const available = () => invoke<boolean>('reports_ready').catch(() => false);

/** Miejsca w plikach Koordo ze śladu błędu, bez ścieżek i treści. */
export const framesOf = (stack = ''): string[] => [...stack.matchAll(/([\w.-]+\.js):(\d+):(\d+)/g)].slice(0, 3).map((m) => m[0]);

export function reportWindow(error: unknown) {
  // odrzucone polecenia to zwykłe napisy, które okno i tak pokazuje
  if (error instanceof Error) void invoke('report_window', { name: error.name, frames: framesOf(error.stack) }).catch(() => {});
}

export function startReports() {
  if (consent()) void tell(true).catch(() => {});
  window.addEventListener('error', (e) => reportWindow(e.error));
  window.addEventListener('unhandledrejection', (e) => reportWindow(e.reason));
}
