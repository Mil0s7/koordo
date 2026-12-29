import { useEffect, useSyncExternalStore } from 'react';
import { cardMounted } from './chatInsights.ts';
import { subscribe, snapshot } from './diagnostics.ts';

export function useObservedCard(folder: string, kind: string, visible = true) {
  const observing = useSyncExternalStore(subscribe, () => snapshot().enabled);
  useEffect(() => observing && visible ? cardMounted(folder, kind) : undefined, [observing, visible, folder, kind]);
}
