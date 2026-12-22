import {useCallback, useEffect, useMemo, useRef, useState} from "react";

import {api, ApiError, principalChangedCode, type ArtifactState} from "@/api/client";
import type {PageRequest, PageResult} from "@/review-frame/page-protocol";
import {createPageSaveSession} from "./page-save.ts";
import {pageSaveStorage, type PageSaveStorage} from "./page-save-storage.ts";

/** What Review shows, as far as a loaded page is concerned. */
interface PageTarget {
  readonly artifactId: string | null;
  /** The selected file, or null for the version's entry file. */
  readonly path: string | null;
  readonly versionId: string | null;
}

/** One loading of a page. Saving moves its target without loading it again. */
interface LoadedPage {
  readonly id: number;
  readonly renderedVersionId: string | null;
  readonly target: PageTarget;
  /** Whether it was opened at the current version; null until that is known. */
  readonly openedCurrent: boolean | null;
  /** Whether someone else changed the page itself since it was loaded. */
  readonly outdated: boolean;
}

export interface PageSave {
  readonly answer: (allowed: boolean) => void;
  readonly asking: boolean;
  /** Whether the open page uses saving, so closing it could lose a change. */
  readonly inUse: () => boolean;
  readonly onPageRequest: ((request: PageRequest) => Promise<PageResult>) | undefined;
  /** Changes whenever the preview must load again. */
  readonly pageId: number;
  /** Loads the updated page, or null while the one on screen is up to date. */
  readonly reload: (() => void) | null;
  readonly renderedVersionId: string | null;
  /** Ends saving for this person and artifact, or null when it is not allowed. */
  readonly turnOff: (() => void) | null;
}

export function usePageSave({canManage, currentVersionId, onPrincipalChanged, onSaved, principalId, projectId, renewSession, target}: {
  readonly canManage: boolean;
  /** The artifact's current version, or null while the selection is loading. */
  readonly currentVersionId: string | null;
  /** Someone else signed in, so Review must start again for them. */
  readonly onPrincipalChanged: () => void;
  /** Refresh Review; `follow` moves the open page to the saved version, if it is still open. */
  readonly onSaved: (state: ArtifactState, follow: () => boolean) => Promise<void>;
  readonly principalId: string;
  readonly projectId: string;
  readonly renewSession: () => Promise<void>;
  readonly target: PageTarget;
}): PageSave {
  const [storedPage, setPage] = useState<LoadedPage>(() => loadedPage(0, target));
  let page = storedPage;
  if (!sameTarget(page.target, target)) page = loadedPage(page.id + 1, target);
  // Making a past version current lets the page that shows it save.
  if (currentVersionId !== null && page.openedCurrent !== true) {
    const openedCurrent = currentVersionId === page.renderedVersionId;
    if (page.openedCurrent !== openedCurrent) page = {...page, openedCurrent};
  }
  if (page !== storedPage) setPage(page);

  const {artifactId} = target;
  const {id: pageId, openedCurrent, outdated, renderedVersionId} = page;
  const usedPageId = useRef<number | null>(null);
  const [prompt, setPrompt] = useState<{readonly resolve: (allowed: boolean) => void} | null>(null);
  const [, setConsentChanges] = useState(0);
  const storage = useMemo((): PageSaveStorage | null => {
    if (artifactId === null) return null;
    // Reading `localStorage` itself throws when the browser blocks it.
    const stored = pageSaveStorage(principalId, artifactId, {
      getItem: (key) => window.localStorage.getItem(key),
      removeItem: (key) => window.localStorage.removeItem(key),
      setItem: (key, value) => window.localStorage.setItem(key, value),
    });
    return {
      ...stored,
      setConsent: (allowed) => {
        stored.setConsent(allowed);
        setConsentChanges((count) => count + 1);
      },
    };
  }, [artifactId, principalId]);

  const latest = useRef({onPrincipalChanged, onSaved, pageId, renewSession});
  latest.current = {onPrincipalChanged, onSaved, pageId, renewSession};

  const onPageRequest = useMemo(() => {
    if (artifactId === null || renderedVersionId === null || openedCurrent === null || storage === null) {
      return undefined;
    }
    // The page keeps its changes and tries again, so only make the next try work.
    const renewing = async <T>(run: () => Promise<T>): Promise<T> => {
      try {
        return await run();
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 401) await latest.current.renewSession();
        if (cause instanceof ApiError && cause.code === principalChangedCode) latest.current.onPrincipalChanged();
        throw cause;
      }
    };
    const answerPage = createPageSaveSession({
      canManage,
      isCurrent: openedCurrent,
      openedVersionId: renderedVersionId,
      ports: {
        askConsent: () => latest.current.pageId === pageId
          ? new Promise((resolve) => { setPrompt({resolve}); })
          : Promise.resolve(false),
        current: () => renewing(() => api.artifact(projectId, artifactId, "throw")),
        onSaved: (state, pageChanged) => latest.current.onSaved(state, () => {
          if (latest.current.pageId !== pageId) return false;
          setPage((open) => open.id === pageId
            ? {...open, outdated: pageChanged, target: {...open.target, versionId: state.version.id}}
            : open);
          return true;
        }),
        publish: ({details, html}) => renewing(async () => {
          const {current} = details;
          const [entry] = current.manifest.entries;
          if (entry === undefined) throw new Error("The artifact has no file to save.");
          return await api.publishHtmlVersion({
            artifactId,
            entry,
            expectedCurrentVersionId: current.version.id,
            html,
            idempotencyKey: crypto.randomUUID(),
            principalId,
            projectId,
            routingMode: current.manifest.routingMode,
          });
        }),
        readFile: (versionId, path) => renewing(() =>
          api.versionFile(projectId, artifactId, versionId, path, "throw")
        ),
      },
      storage,
    });
    return (request: PageRequest): Promise<PageResult> => {
      if (canManage && openedCurrent) usedPageId.current = pageId;
      return answerPage(request);
    };
  }, [artifactId, canManage, openedCurrent, pageId, principalId, projectId, renderedVersionId, storage]);

  const answer = useCallback((allowed: boolean): void => {
    prompt?.resolve(allowed);
    setPrompt(null);
  }, [prompt]);
  // Leaving the page while it is asking is not a yes.
  useEffect(() => () => {
    setPrompt((open) => {
      open?.resolve(false);
      return null;
    });
  }, [pageId]);

  return {
    answer,
    asking: prompt !== null,
    inUse: () => usedPageId.current === latest.current.pageId,
    onPageRequest,
    pageId,
    reload: outdated ? () => setPage((open) => loadedPage(open.id + 1, open.target)) : null,
    renderedVersionId,
    turnOff: storage?.consent() === true ? () => storage.setConsent(false) : null,
  };
}

function loadedPage(id: number, target: PageTarget): LoadedPage {
  return {id, openedCurrent: null, outdated: false, renderedVersionId: target.versionId, target};
}

function sameTarget(left: PageTarget, right: PageTarget): boolean {
  return left.artifactId === right.artifactId
    && left.path === right.path
    && left.versionId === right.versionId;
}
