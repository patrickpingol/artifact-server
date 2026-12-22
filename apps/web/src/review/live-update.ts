/** What an open page does about a version published since: wait, ask first, or show it. */
export type LiveUpdate = "none" | "wait" | "offer" | "show";

export function liveUpdate({busy, following, openComments, unsaved, updated}: {
  /** A save is in progress or a comment is being written. */
  readonly busy: boolean;
  /** The page was opened at the current version, not at a past one on purpose. */
  readonly following: boolean;
  /** Comments belong to their version, so an update would take them off the screen. */
  readonly openComments: number;
  /** The page's last change could not be saved. */
  readonly unsaved: boolean;
  readonly updated: boolean;
}): LiveUpdate {
  if (!updated || !following) return "none";
  if (busy) return "wait";
  return openComments > 0 || unsaved ? "offer" : "show";
}
