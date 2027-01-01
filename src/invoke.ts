import { invoke as native } from '@tauri-apps/api/core';
import { begin } from './diagnostics.ts';
import { measureCommand } from './workPerformance.ts';

/** The last failure of each command in each project: a check repeated every few seconds is logged once. */
const failures = new Map<string, string>();

function logFailure(command: string, folder: string, value: unknown, rejected: boolean) {
  const result = value as { ok?: boolean; log?: unknown; error?: unknown } | null;
  const why = rejected ? String(value) : result?.ok === false || result?.error ? String(result.error || result.log || 'failed') : '';
  const key = `${command}|${folder}`;
  if (failures.get(key) === why || (!why && !failures.delete(key))) return;
  if (why) failures.set(key, why);
  void native('trace', { folder, kind: why ? 'command_failed' : 'command_recovered', data: { command, ...(why && { why }) } }).catch(() => {});
}

export const invoke: typeof native = <T>(...args: Parameters<typeof native>) => {
  const finish = begin(args[0]);
  const measure = measureCommand(args[0]);
  const request = native<T>(...args);
  if (measure) void request.then(() => measure(false), () => measure(true));
  if (finish) {
    // Observe the original promise without changing its value or rejection.
    void request.then(value => finish(value), error => finish(error, true)).catch(() => {});
  }
  const folder = (args[1] as { folder?: unknown } | undefined)?.folder;
  if (args[0] !== 'trace' && typeof folder === 'string') {
    void request.then(value => logFailure(args[0], folder, value, false), error => logFailure(args[0], folder, error, true)).catch(() => {});
  }
  return request;
};
