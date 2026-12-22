/** How long a page may take to say what it wants to keep. */
const answerMilliseconds = 500;

/**
 * What a page keeps when a new version replaces it, such as unsaved changes
 * and its scroll position. It stays in this tab, is meant for one target and
 * is given out once.
 */
export interface PageHandover {
  /** Ask the open page through `send`; resolves to whether it answered in time. */
  ask(target: string, send: () => void): Promise<boolean>;
  receive(valueJson: string): void;
  take(target: string): string | null;
}

/** The one page that may receive a handover. */
export function handoverTarget({artifactId, path, principalId, versionId}: {
  readonly artifactId: string;
  /** The selected file, or null for the version's entry file. */
  readonly path: string | null;
  readonly principalId: string;
  readonly versionId: string;
}): string {
  return JSON.stringify([principalId, artifactId, versionId, path]);
}

export function createPageHandover(): PageHandover {
  let kept: {readonly target: string; readonly valueJson: string} | null = null;
  // Set only while a page is being asked, so any other answer is dropped.
  let answer: ((valueJson: string | null) => void) | null = null;
  return {
    ask: async (target, send) => {
      kept = null;
      const {promise, resolve} = Promise.withResolvers<string | null>();
      const timer = setTimeout(() => resolve(null), answerMilliseconds);
      answer = resolve;
      send();
      const valueJson = await promise;
      answer = null;
      clearTimeout(timer);
      if (valueJson === null) return false;
      kept = {target, valueJson};
      return true;
    },
    receive: (valueJson) => answer?.(valueJson),
    take: (target) => {
      if (kept?.target !== target) return null;
      const {valueJson} = kept;
      kept = null;
      return valueJson;
    },
  };
}
