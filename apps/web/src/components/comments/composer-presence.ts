import {useEffect, useSyncExternalStore} from "react";

/*
 * Whether any comment is being written. A page that saves itself moves Review
 * to a new version, which would close the composer, so that move waits for it.
 */

let openComposers = 0;
const listeners = new Set<() => void>();

function change(by: number): void {
  openComposers += by;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function isComposing(): boolean {
  return openComposers > 0;
}

export function useComposing(): boolean {
  return useSyncExternalStore(subscribe, isComposing);
}

/** Count the calling composer for as long as it is mounted. */
export function useComposerPresence(): void {
  useEffect(() => {
    change(1);
    return () => change(-1);
  }, []);
}
