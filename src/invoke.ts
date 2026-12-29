import { invoke as native } from '@tauri-apps/api/core';
import { begin } from './diagnostics.ts';

export const invoke: typeof native = <T>(...args: Parameters<typeof native>) => {
  const finish = begin(args[0]);
  const request = native<T>(...args);
  if (finish) {
    // Observe the original promise without changing its value or rejection.
    void request.then(value => finish(value), error => finish(error, true)).catch(() => {});
  }
  return request;
};
