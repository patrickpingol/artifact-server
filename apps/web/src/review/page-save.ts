import {ApiError, type ArtifactDetails, type ArtifactState} from "../api/client.ts";
import type {PageRequest, PageResult} from "../review-frame/page-protocol.ts";
import type {PageSaveStorage} from "./page-save-storage.ts";
import {matchesDigest, readPageState, replacePageState} from "./page-state.ts";

/** What saving needs from the server and from the person. */
export interface PageSavePorts {
  current(): Promise<ArtifactDetails>;
  readFile(versionId: string, path: string): Promise<string>;
  publish(input: {
    readonly details: ArtifactDetails;
    readonly html: string;
  }): Promise<ArtifactState>;
  askConsent(): Promise<boolean>;
  /** `pageChanged`: someone else changed more than the state since the page opened. */
  onSaved(state: ArtifactState, pageChanged: boolean): Promise<void>;
}

interface SavablePage {
  readonly details: ArtifactDetails;
  readonly html: string;
  readonly path: string;
  readonly stateJson: string;
}

/**
 * Answer one loaded page's requests. The session outlives each save, because
 * the page stays in place while the artifact's current version moves on.
 */
export function createPageSaveSession({alreadyDeclined = false, canManage, handover, isCurrent, openedVersionId, ports, storage}: {
  /** The viewer said no to the page this one replaced, and is not asked again. */
  readonly alreadyDeclined?: boolean;
  readonly canManage: boolean;
  /** What this page was given by the one it replaced, and gives to the next. */
  readonly handover: {
    receive(valueJson: string): void;
    take(): string | null;
  };
  readonly isCurrent: boolean;
  readonly openedVersionId: string;
  readonly ports: PageSavePorts;
  readonly storage: PageSaveStorage;
}): (request: PageRequest) => Promise<PageResult> {
  // The version whose state the page has seen: opened, saved or returned to it.
  let baseVersionId = openedVersionId;
  let declined = alreadyDeclined;
  let conflicts = 0;
  let pageChanged = false;
  let queue: Promise<unknown> = Promise.resolve();

  const mayPublish = async (): Promise<boolean> => {
    if (storage.consent()) return true;
    if (declined) return false;
    const answer = await ports.askConsent();
    if (answer) storage.setConsent(true);
    else declined = true;
    return answer;
  };

  /** Hand the page the newest state, which becomes what its next save builds on. */
  const conflict = async (page: SavablePage): Promise<PageResult> => {
    pageChanged = !await openedAs(page);
    conflicts += 1;
    baseVersionId = page.details.current.version.id;
    return {stateJson: page.stateJson, status: "conflict"};
  };

  /** Whether the page on screen differs from this one only in its state. */
  const openedAs = async (page: SavablePage): Promise<boolean> => {
    try {
      const opened = await ports.readFile(openedVersionId, page.path);
      return replacePageState(opened, "null") === replacePageState(page.html, "null");
    } catch {
      return false;
    }
  };

  const save = async (stateJson: string, conflictsWhenSent: number): Promise<PageResult> => {
    if (!canManage) return {reason: "not_allowed", status: "refused"};
    if (!isCurrent) return {reason: "past_version", status: "refused"};
    const page = await readSavablePage(ports);
    const html = page === null ? null : replacePageState(page.html, stateJson);
    if (page === null || html === null) return {reason: "unsupported", status: "refused"};
    if (!await mayPublish()) return {reason: "declined", status: "refused"};
    // A save sent before an earlier one met a conflict was made without the newer state.
    if (page.details.current.version.id !== baseVersionId || conflictsWhenSent !== conflicts) {
      return await conflict(page);
    }
    let published: ArtifactState;
    try {
      published = await ports.publish({details: page.details, html});
    } catch (cause) {
      if (!(cause instanceof ApiError) || cause.status !== 409) throw cause;
      const latest = await readSavablePage(ports);
      if (latest === null) return {reason: "unsupported", status: "refused"};
      // Other refusals share the status. Only a newer version is a conflict.
      if (latest.details.current.version.id === baseVersionId) throw cause;
      return await conflict(latest);
    }
    baseVersionId = published.version.id;
    try {
      await ports.onSaved(published, pageChanged);
    } catch {
      // The version exists, so a failed refresh of Review is not a failed save.
    }
    return {status: "saved", versionNumber: published.version.number};
  };

  return async (request) => {
    try {
      if (request.op === "load") {
        return {
          canSave: canManage && isCurrent,
          handoverJson: handover.take(),
          rememberedJson: storage.remembered(),
          status: "ready",
        };
      }
      if (request.op === "remember") {
        storage.remember(request.valueJson);
        return {status: "remembered"};
      }
      if (request.op === "handover") {
        handover.receive(request.valueJson);
        return {status: "remembered"};
      }
      const {stateJson} = request;
      const conflictsWhenSent = conflicts;
      const saving = queue.then(() => save(stateJson, conflictsWhenSent));
      queue = saving.catch(() => undefined);
      return await saving;
    } catch (cause) {
      return {
        message: cause instanceof Error ? cause.message : "The page could not be saved.",
        status: "failed",
      };
    }
  };
}

/** The current version, if it is one HTML file whose state block can be replaced. */
async function readSavablePage(ports: PageSavePorts): Promise<SavablePage | null> {
  const details = await ports.current();
  const {entries} = details.current.manifest;
  const entry = entries[0];
  if (entry === undefined || entries.length !== 1) return null;
  if (entry.mediaType.split(";", 1)[0]?.trim().toLowerCase() !== "text/html") return null;
  const html = await ports.readFile(details.current.version.id, entry.path);
  const stateJson = readPageState(html);
  if (stateJson === null || !await matchesDigest(html, entry.sha256)) return null;
  return {details, html, path: entry.path, stateJson};
}
