import {type RefObject, useCallback, useEffect, useMemo, useRef, useState} from "react";

import {api, ApiError, principalChangedCode, type ArtifactState} from "@/api/client";
import type {PageRequest, PageResult} from "@/review-frame/page-protocol";
import {createPageHandover, handoverTarget} from "./page-handover.ts";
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

interface SaveActivity {
  readonly changes: number;
  readonly pending: number;
  readonly unsavedPageId: number | null;
}

export interface PageSave {
  /** Changes whenever a save starts or ends. */
  readonly activity: number;
  /** Set by the preview while it can tell the open page about an update. */
  readonly announceUpdateRef: RefObject<(() => void) | null>;
  readonly answer: (allowed: boolean) => void;
  readonly asking: boolean;
  /** Whether the page was opened at the current version, so it follows new ones. */
  readonly following: boolean;
  /** Let the open page keep something for this version; false when it keeps nothing. */
  readonly handOver: (versionId: string) => Promise<boolean>;
  /** Whether the open page uses saving, so closing it could lose a change. */
  readonly inUse: () => boolean;
  readonly onPageRequest: ((request: PageRequest) => Promise<PageResult>) | undefined;
  /** Changes whenever the preview must load again. */
  readonly pageId: number;
  /** Loads the updated page, or null while the one on screen is up to date. */
  readonly reload: (() => void) | null;
  readonly renderedVersionId: string | null;
  /** Whether the open page replaced the one before it as an update. */
  readonly replacing: boolean;
  readonly saving: boolean;
  /** Call right before an update replaces the open page. */
  readonly updating: () => void;
  /** Whether the open page's last change was declined or failed to save. */
  readonly unsaved: boolean;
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

  const {artifactId, path: selectedPath} = target;
  const {id: pageId, openedCurrent, outdated, renderedVersionId} = page;
  const usedPageId = useRef<number | null>(null);
  const contactedPageId = useRef<number | null>(null);
  // An update is not a new visit, so a "Not now" carries over to the page it loads.
  const declined = useRef<{readonly artifactId: string | null; readonly pageId: number} | null>(null);
  const announceUpdateRef = useRef<(() => void) | null>(null);
  const [updatedPageId, setUpdatedPageId] = useState<number | null>(null);
  const [handover] = useState(createPageHandover);
  const [saves, setSaves] = useState<SaveActivity>({changes: 0, pending: 0, unsavedPageId: null});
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
      alreadyDeclined: declined.current?.pageId === pageId && declined.current.artifactId === artifactId,
      canManage,
      handover: {receive: (valueJson) => handover.receive(valueJson), take: () =>
        handover.take(handoverTarget({artifactId, path: selectedPath, principalId, versionId: renderedVersionId}))},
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
    return async (request: PageRequest): Promise<PageResult> => {
      contactedPageId.current = pageId;
      if (canManage && openedCurrent) usedPageId.current = pageId;
      if (request.op !== "save") return await answerPage(request);
      setSaves((current) => ({...current, changes: current.changes + 1, pending: current.pending + 1}));
      let unsaved = true;
      try {
        const result = await answerPage(request);
        const refused = result.status === "refused" && result.reason === "declined";
        if (refused) declined.current = {artifactId, pageId};
        unsaved = refused || result.status === "failed";
        return result;
      } finally {
        setSaves((current) => ({
          changes: current.changes + 1,
          pending: current.pending - 1,
          unsavedPageId: unsaved ? pageId : null,
        }));
      }
    };
  }, [artifactId, canManage, handover, openedCurrent, pageId, principalId, projectId, renderedVersionId, selectedPath, storage]);

  const handOver = useCallback(async (versionId: string): Promise<boolean> => {
    const announce = announceUpdateRef.current;
    // A page that never contacted Review has nothing to answer with.
    if (announce === null || contactedPageId.current !== latest.current.pageId
      || artifactId === null) return false;
    return await handover.ask(handoverTarget({artifactId, path: selectedPath, principalId, versionId}), announce);
  }, [artifactId, handover, principalId, selectedPath]);
  const updating = useCallback((): void => {
    setUpdatedPageId(latest.current.pageId);
    const {current} = declined;
    if (current?.pageId === latest.current.pageId) declined.current = {...current, pageId: current.pageId + 1};
  }, []);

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
    activity: saves.changes,
    announceUpdateRef,
    answer,
    asking: prompt !== null,
    following: openedCurrent === true,
    handOver,
    inUse: () => usedPageId.current === latest.current.pageId,
    onPageRequest,
    pageId,
    reload: outdated ? () => setPage((open) => loadedPage(open.id + 1, open.target)) : null,
    renderedVersionId,
    replacing: updatedPageId !== null && updatedPageId + 1 === pageId,
    saving: saves.pending > 0,
    unsaved: saves.unsavedPageId === pageId,
    updating,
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
