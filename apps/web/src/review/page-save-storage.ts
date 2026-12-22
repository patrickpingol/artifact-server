const allowed = "allowed";

/** One person's page-saving choices for one artifact, kept in this browser. */
export interface PageSaveStorage {
  consent(): boolean;
  setConsent(allowed: boolean): void;
  remembered(): string | null;
  /** Throws when the browser refuses to store the value. */
  remember(valueJson: string): void;
}

export function pageSaveStorage(
  principalId: string,
  artifactId: string,
  store: Pick<Storage, "getItem" | "removeItem" | "setItem">,
): PageSaveStorage {
  const consentKey = `artifact-page-save:${principalId}:${artifactId}`;
  const memoryKey = `artifact-page-memory:${principalId}:${artifactId}`;
  // Holds the answer for this visit when the browser will not store it.
  let allowedThisVisit = false;
  const read = (key: string): string | null => {
    try {
      return store.getItem(key);
    } catch {
      return null;
    }
  };
  return {
    consent: () => allowedThisVisit || read(consentKey) === allowed,
    remember: (valueJson) => store.setItem(memoryKey, valueJson),
    remembered: () => read(memoryKey),
    setConsent: (next) => {
      try {
        if (next) store.setItem(consentKey, allowed);
        else store.removeItem(consentKey);
        // The stored answer rules, so turning it off reaches every open tab.
        allowedThisVisit = false;
      } catch {
        // Blocked storage never held an answer, so this visit's is the only one.
        allowedThisVisit = next;
      }
    },
  };
}
