import {useCallback, useEffect, useRef, useState} from "react";

import {api, type ArtifactDetails} from "@/api/client";
import {useCommentPoll} from "@/components/comments/comment-poll";
import {liveUpdate} from "./live-update.ts";
import {reviewOverlayOpen} from "./review-shortcuts.tsx";
import type {VersionListItem} from "./review-history.tsx";
import type {PageSave} from "./use-page-save.ts";

interface LiveUpdateOffer {
  /** Shows the newer version, or null while there is nothing to ask. */
  readonly offer: (() => void) | null;
}

/** A newer release, and what Review showed when it was found. */
interface FoundRelease {
  readonly activity: number;
  readonly details: ArtifactDetails;
  readonly foundFrom: ArtifactDetails;
  readonly versions: readonly VersionListItem[];
}

/**
 * Keep an open page at the artifact's current version. Asking on the comment
 * timer works on every deployment; how Review hears of a version can change
 * without changing what it does about one.
 */
export function useLiveUpdate({busy, details, onShow, openComments, pageSave, shownVersionId}: {
  /** A comment is being written or the discussion is still loading. */
  readonly busy: boolean;
  readonly details: ArtifactDetails | null;
  readonly onShow: (details: ArtifactDetails, versions: readonly VersionListItem[] | null) => void;
  readonly openComments: number;
  readonly pageSave: PageSave;
  readonly shownVersionId: string | null;
}): LiveUpdateOffer {
  const [found, setFound] = useState<FoundRelease | null>(null);
  // The update for which a page with an unsaved change kept nothing.
  const [unanswered, setUnanswered] = useState<string | null>(null);
  const {activity, following, handOver, reload} = pageSave;
  const release = found !== null && found.activity === activity && found.foundFrom === details ? found : null;
  const newest = release?.details ?? details;
  const newestVersionId = newest?.current.version.id ?? null;
  const moved = shownVersionId !== null && newestVersionId !== null && newestVersionId !== shownVersionId;
  const key = `${newestVersionId}:${activity}`;
  const update = liveUpdate({
    busy: busy || pageSave.saving,
    following,
    openComments,
    unsaved: pageSave.unsaved && unanswered === key,
    updated: moved || reload !== null,
  });
  const show = (): void => {
    pageSave.updating();
    if (moved && newest !== null) onShow(newest, release?.versions ?? null);
    else reload?.();
  };
  const current = {activity, details, handOver, key, newestVersionId, show, shownVersionId, unsaved: pageSave.unsaved, update};
  const latest = useRef(current);
  latest.current = current;

  const asking = useRef(false);
  /** Give the open page a moment to keep its changes, then show the newest version. */
  const replacePage = useCallback(async (chosen: boolean): Promise<void> => {
    const {handOver: ask, newestVersionId: versionId} = latest.current;
    // An open dialog confirms something about the version on screen, so the next check tries again.
    if (asking.current || versionId === null || (!chosen && reviewOverlayOpen())) return;
    asking.current = true;
    const kept = await ask(versionId);
    asking.current = false;
    const now = latest.current;
    if (now.newestVersionId !== versionId) {
      await replacePage(chosen);
      return;
    }
    if (!chosen && reviewOverlayOpen()) return;
    if (!kept && now.unsaved && !chosen) setUnanswered(now.key);
    else if (now.update === "show" || (chosen && now.update === "offer")) now.show();
  }, []);

  const check = useCallback(async (): Promise<void> => {
    const asked = latest.current;
    if (asked.details === null) return;
    const {id, projectId} = asked.details.artifact;
    try {
      const answer = await api.artifact(projectId, id, "throw");
      const versions = answer.current.version.id === asked.shownVersionId
        ? null
        : await api.versions(projectId, id);
      // An answer from before a save or a move would take the page back.
      const now = latest.current;
      if (now.activity !== asked.activity || now.details !== asked.details
        || now.shownVersionId !== asked.shownVersionId) return;
      setFound(versions === null
        ? null
        : {activity: asked.activity, details: answer, foundFrom: asked.details, versions});
    } catch {
      // The page stays as it is, and the next check tries again.
    }
    // An update that a dialog held back is not announced by a change of state.
    if (latest.current.update === "show") await replacePage(false);
  }, [replacePage]);
  useCommentPoll(check, following);

  useEffect(() => {
    if (update === "show") void replacePage(false);
  }, [key, replacePage, update]);

  return {offer: update === "offer" ? () => void replacePage(true) : null};
}
