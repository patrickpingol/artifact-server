/** PRV-007: when a page may save, what it is told, and what is published. */

import {createHash} from "node:crypto";

import {describe, expect, test} from "vitest";

import {
  ApiError,
  type ArtifactDetails,
  type ArtifactState,
} from "../../apps/web/src/api/client.js";
import type {PageRequest, PageResult} from "../../apps/web/src/review-frame/page-protocol.js";
import {pageSaveStorage, type PageSaveStorage} from "../../apps/web/src/review/page-save-storage.js";
import {createPageSaveSession} from "../../apps/web/src/review/page-save.js";
import {readPageState} from "../../apps/web/src/review/page-state.js";

const createdAt = "2026-12-22T00:00:00.000Z";

function trackerPage(stateJson: string): string {
  return `<!doctype html><title>Tracker</title><script type="application/json" id="artifact-state">${stateJson}</script>`;
}

/** A Storage that keeps its entries in memory. */
class MemoryStorage implements Storage {
  readonly #items = new Map<string, string>();
  get length(): number { return this.#items.size; }
  clear(): void { this.#items.clear(); }
  getItem(key: string): string | null { return this.#items.get(key) ?? null; }
  key(index: number): string | null { return [...this.#items.keys()][index] ?? null; }
  removeItem(key: string): void { this.#items.delete(key); }
  setItem(key: string, value: string): void { this.#items.set(key, value); }
}

/** Browser storage as it behaves when the user has blocked it. */
class BlockedStorage extends MemoryStorage {
  override getItem(): string | null { throw new Error("Storage is blocked."); }
  override removeItem(): void { throw new Error("Storage is blocked."); }
  override setItem(): void { throw new Error("Storage is blocked."); }
}

/** One artifact on an in-memory server that enforces the expected version. */
class TrackerServer {
  readonly asked: number[] = [];
  readonly published: string[] = [];
  readonly saved: number[] = [];
  readonly updates: boolean[] = [];
  answer = true;
  beforeCommit: () => void = () => undefined;
  extraFile = false;
  mediaType = "text/html; charset=utf-8";
  storedDigest: string | null = null;
  readonly #pages: string[];

  constructor(html = trackerPage('{"done":[]}')) {
    this.#pages = [html];
  }

  /** Another author publishes a version. */
  publishElsewhere(html: string): void {
    this.#pages.push(html);
  }

  details(): ArtifactDetails {
    const html = this.#pages.at(-1) ?? "";
    const id = `ver_${this.#pages.length}`;
    const entry = {
      disposition: "inline" as const,
      mediaType: this.mediaType,
      path: "index.html",
      sha256: this.storedDigest ?? createHash("sha256").update(html).digest("hex"),
      size: html.length,
    };
    const link = "https://artifacts.example/";
    return {
      artifact: {
        accessSetting: "account_required", createdAt, currentVersionId: id, deletedAt: null,
        id: "art_1", name: "Tracker", ownerPrincipalId: "usr_1", projectId: "prj_1",
        reviewMode: "interact", tags: [],
      },
      current: {
        links: {review: link, version: link},
        manifest: {
          digest: "digest",
          entries: this.extraFile ? [entry, {...entry, path: "style.css"}] : [entry],
          entryPath: "index.html",
          routingMode: "static",
        },
        version: this.version(),
      },
      links: {artifact: link, management: link},
    };
  }

  version(): ArtifactDetails["current"]["version"] {
    return {
      artifactId: "art_1", contentToken: "token", createdAt, entryPath: "index.html",
      id: `ver_${this.#pages.length}`, manifestDigest: "digest", number: this.#pages.length,
      projectId: "prj_1", publisherPrincipalId: "usr_1", routingMode: "static",
    };
  }

  /** What the page before this one handed over, and what this one hands over. */
  readonly handedOver: string[] = [];
  handedToPage: string | null = null;
  readonly handover = {
    receive: (valueJson: string): void => { this.handedOver.push(valueJson); },
    take: (): string | null => this.handedToPage,
  };

  /** A page opened now, at the current version unless told otherwise. */
  open(options: {
    readonly canManage?: boolean;
    readonly isCurrent?: boolean;
    readonly openedVersionId?: string;
    readonly storage?: PageSaveStorage;
  } = {}): (request: PageRequest) => Promise<PageResult> {
    return createPageSaveSession({
      canManage: options.canManage ?? true,
      handover: this.handover,
      isCurrent: options.isCurrent ?? true,
      openedVersionId: options.openedVersionId ?? this.version().id,
      ports: {
        askConsent: async () => {
          this.asked.push(this.#pages.length);
          return this.answer;
        },
        current: async () => this.details(),
        onSaved: async (state, pageChanged) => {
          this.saved.push(state.version.number);
          this.updates.push(pageChanged);
        },
        publish: async ({details, html}): Promise<ArtifactState> => {
          this.beforeCommit();
          if (details.current.version.id !== this.version().id) {
            throw new ApiError("VERSION_CONFLICT", "The current version changed.", 409);
          }
          this.#pages.push(html);
          this.published.push(readPageState(html) ?? "");
          const {artifact, links} = this.details();
          return {
            artifact, links: {artifact: links.artifact, version: links.artifact},
            replayed: false, version: this.version(),
          };
        },
        readFile: async (versionId) => this.#pages[Number(versionId.slice("ver_".length)) - 1] ?? "",
      },
      storage: options.storage ?? pageSaveStorage("usr_1", "art_1", new MemoryStorage()),
    });
  }
}

const base = {id: "request", type: "artifact-page", v: 1} as const;
const load: PageRequest = {...base, op: "load"};
const save = (stateJson: string): PageRequest => ({...base, op: "save", stateJson});
const remember = (valueJson: string): PageRequest => ({...base, op: "remember", valueJson});

describe("page save rules", () => {
  test("a permitted save publishes the state and reports the new version", async () => {
    const server = new TrackerServer();
    const send = server.open();
    expect(await send(save('{"done":[1]}'))).toEqual({status: "saved", versionNumber: 2});
    expect(server.published).toEqual(['{"done":[1]}']);
    expect(server.saved).toEqual([2]);
    expect(await send(save('{"done":[1,2]}'))).toEqual({status: "saved", versionNumber: 3});
    expect(server.asked).toHaveLength(1);
  });

  test("a viewer who cannot manage the artifact is refused without a prompt", async () => {
    const server = new TrackerServer();
    const send = server.open({canManage: false, isCurrent: false});
    expect(await send(save("{}"))).toEqual({reason: "not_allowed", status: "refused"});
    expect(await send(load)).toEqual({canSave: false, handoverJson: null, rememberedJson: null, status: "ready"});
    expect(server.asked).toEqual([]);
    expect(server.published).toEqual([]);
  });

  test("a page opened at a past version is refused without a prompt", async () => {
    const server = new TrackerServer();
    const send = server.open({isCurrent: false});
    expect(await send(save("{}"))).toEqual({reason: "past_version", status: "refused"});
    expect(await send(load)).toMatchObject({canSave: false});
    expect(server.asked).toEqual([]);
    expect(server.published).toEqual([]);
  });

  test("only one intact HTML file with a state block is supported", async () => {
    const several = new TrackerServer();
    several.extraFile = true;
    const text = new TrackerServer();
    text.mediaType = "text/plain";
    const altered = new TrackerServer();
    altered.storedDigest = "0".repeat(64);
    const plain = new TrackerServer("<!doctype html><title>No state</title>");
    await Promise.all([several, text, altered, plain].map(async (server) => {
      expect(await server.open()(save("{}"))).toEqual({reason: "unsupported", status: "refused"});
      expect(server.asked).toEqual([]);
      expect(server.published).toEqual([]);
    }));
  });

  test("declining publishes nothing and is asked again only on the next page load", async () => {
    const server = new TrackerServer();
    server.answer = false;
    const storage = pageSaveStorage("usr_1", "art_1", new MemoryStorage());
    const send = server.open({storage});
    const declined = {reason: "declined", status: "refused"};
    expect(await send(save("{}"))).toEqual(declined);
    expect(await send(save("{}"))).toEqual(declined);
    expect(server.asked).toHaveLength(1);
    server.answer = true;
    expect(await server.open({storage})(save("{}"))).toMatchObject({status: "saved"});
    expect(server.asked).toHaveLength(2);
    expect(server.published).toHaveLength(1);
  });

  test("a page gets and gives a handover without publishing or asking", async () => {
    const server = new TrackerServer();
    server.handedToPage = '{"unsaved":[1]}';
    const send = server.open();
    expect(await send(load)).toMatchObject({handoverJson: '{"unsaved":[1]}'});
    expect(await send({...base, op: "handover", valueJson: '{"unsaved":[2]}'})).toEqual({status: "remembered"});
    expect(server.handedOver).toEqual(['{"unsaved":[2]}']);
    expect(server.published).toEqual([]);
    expect(server.asked).toEqual([]);
  });

  test("turning saving off in another tab makes this one ask again", () => {
    const store = new MemoryStorage();
    const pageTab = pageSaveStorage("usr_1", "art_1", store);
    const reviewTab = pageSaveStorage("usr_1", "art_1", store);
    pageTab.setConsent(true);
    expect(reviewTab.consent()).toBe(true);
    reviewTab.setConsent(false);
    expect(pageTab.consent()).toBe(false);
  });

  test("turning saving off makes the same page ask again", async () => {
    const server = new TrackerServer();
    const storage = pageSaveStorage("usr_1", "art_1", new MemoryStorage());
    const send = server.open({storage});
    await send(save("{}"));
    storage.setConsent(false);
    await send(save("{}"));
    expect(server.asked).toHaveLength(2);
  });
});

describe("page save conflicts", () => {
  test("a version published since the page opened is returned, then merged once", async () => {
    const server = new TrackerServer();
    const send = server.open();
    server.publishElsewhere(trackerPage('{"done":[7]}'));
    expect(await send(save('{"done":[1]}'))).toEqual({stateJson: '{"done":[7]}', status: "conflict"});
    expect(server.published).toEqual([]);
    expect(await send(save('{"done":[7,1]}'))).toEqual({status: "saved", versionNumber: 3});
    expect(server.published).toEqual(['{"done":[7,1]}']);
  });

  test("a version published during the save is returned the same way", async () => {
    const server = new TrackerServer();
    const send = server.open();
    server.beforeCommit = () => {
      server.beforeCommit = () => undefined;
      server.publishElsewhere(trackerPage('{"done":[7]}'));
    };
    expect(await send(save('{"done":[1]}'))).toEqual({stateJson: '{"done":[7]}', status: "conflict"});
    expect(server.published).toEqual([]);
    expect(await send(save('{"done":[7,1]}'))).toEqual({status: "saved", versionNumber: 3});
  });

  test("a save sent before the page saw a conflict cannot overwrite the newer version", async () => {
    const server = new TrackerServer();
    const send = server.open();
    server.publishElsewhere(trackerPage('{"done":[7]}'));
    const conflict = {stateJson: '{"done":[7]}', status: "conflict"};
    expect(await Promise.all([send(save("[1]")), send(save("[1,2]"))])).toEqual([conflict, conflict]);
    expect(server.published).toEqual([]);
    expect(await send(save("[7,1,2]"))).toEqual({status: "saved", versionNumber: 3});
  });

  test("a merged save says whether the page itself changed, not only its state", async () => {
    const server = new TrackerServer();
    const send = server.open();
    server.publishElsewhere(trackerPage('{"done":[7]}'));
    await send(save("[1]"));
    await send(save("[7,1]"));
    server.publishElsewhere(trackerPage("[7,1,8]").replace("Tracker", "Tracker, second edition"));
    await send(save("[7,1,2]"));
    await send(save("[7,1,8,2]"));
    await send(save("[7,1,8,2,3]"));
    expect(server.updates).toEqual([false, true, true]);
  });

  test("a refusal that is not about the version is a failure, not an endless conflict", async () => {
    const server = new TrackerServer();
    const send = server.open();
    server.beforeCommit = () => { throw new ApiError("PROJECT_ARCHIVED", "The project is archived.", 409); };
    expect(await send(save("{}"))).toEqual({message: "The project is archived.", status: "failed"});
  });

  test("overlapping saves publish in order, each on top of the last", async () => {
    const server = new TrackerServer();
    const send = server.open();
    expect(await Promise.all([send(save("[1]")), send(save("[1,2]"))])).toEqual([
      {status: "saved", versionNumber: 2},
      {status: "saved", versionNumber: 3},
    ]);
    expect(server.published).toEqual(["[1]", "[1,2]"]);
    expect(server.asked).toHaveLength(1);
  });

  test("a failed save says why and leaves the next one free to succeed", async () => {
    const server = new TrackerServer();
    const send = server.open();
    server.beforeCommit = () => {
      server.beforeCommit = () => undefined;
      throw new TypeError("Failed to fetch");
    };
    expect(await send(save("[1]"))).toMatchObject({status: "failed"});
    expect(await send(save("[1,2]"))).toEqual({status: "saved", versionNumber: 2});
    expect(server.published).toEqual(["[1,2]"]);
  });
});

describe("remembered data", () => {
  test("is returned on load and never publishes", async () => {
    const server = new TrackerServer();
    const storage = pageSaveStorage("usr_1", "art_1", new MemoryStorage());
    expect(await server.open({storage})(remember('{"filter":"open"}'))).toEqual({status: "remembered"});
    expect(await server.open({storage})(load))
      .toEqual({canSave: true, handoverJson: null, rememberedJson: '{"filter":"open"}', status: "ready"});
    expect(server.asked).toEqual([]);
    expect(server.published).toEqual([]);
  });

  test("belongs to one person and one artifact", () => {
    const store = new MemoryStorage();
    const own = pageSaveStorage("usr_1", "art_1", store);
    own.setConsent(true);
    own.remember("[1]");
    for (const other of [pageSaveStorage("usr_2", "art_1", store), pageSaveStorage("usr_1", "art_2", store)]) {
      expect(other.consent()).toBe(false);
      expect(other.remembered()).toBeNull();
    }
    expect(pageSaveStorage("usr_1", "art_1", store).consent()).toBe(true);
    own.setConsent(false);
    expect(pageSaveStorage("usr_1", "art_1", store).consent()).toBe(false);
  });

  test("blocked browser storage breaks neither loading nor saving", async () => {
    const server = new TrackerServer();
    const send = server.open({storage: pageSaveStorage("usr_1", "art_1", new BlockedStorage())});
    expect(await send(load)).toEqual({canSave: true, handoverJson: null, rememberedJson: null, status: "ready"});
    expect(await send(save("[1]"))).toMatchObject({status: "saved"});
    expect(await send(save("[2]"))).toMatchObject({status: "saved"});
    expect(server.asked).toHaveLength(1);
    expect(await send(remember("[1]"))).toMatchObject({status: "failed"});
  });
});
