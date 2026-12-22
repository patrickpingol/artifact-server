import {expect, test, type Page} from "@playwright/test";

import {pageViewHref} from "../../apps/web/src/review/review-routes.js";
import type {PublishResponse} from "../support/publishing.js";
import {apiHeaders} from "../support/runtime-harness.js";
import type {BrowserFixture} from "./browser-fixture.js";
import {createThreadOverApi} from "./comment-api.js";
import {
  artifactPage, consentPrompt, savedVersions, storedTicks, tracker, withFixture,
} from "./page-save-fixture.js";
import {publishFiles} from "./review-files-fixture.js";

type View = "page" | "review";

async function open(fixture: BrowserFixture, published: PublishResponse, view: View): Promise<void> {
  const {baseUrl} = fixture.server;
  await fixture.page.clock.install();
  await fixture.page.goto(view === "page"
    ? `${baseUrl}${pageViewHref("prj_default", published.artifact.id)}`
    : `${baseUrl}/review?project=prj_default&artifact=${published.artifact.id}&version=${published.version.id}&mode=interact`);
  await expect(artifactPage(fixture.page).locator("#status")).toHaveText(/Ready|Read only/u);
}

/** Mark the loaded document, so a reload can be told from an unchanged page. */
async function mark(page: Page): Promise<void> {
  await artifactPage(page).locator("body").evaluate(() => { document.documentElement.dataset["marker"] = "same page"; });
}

async function expectSamePage(page: Page): Promise<void> {
  await expect(artifactPage(page).locator("html")).toHaveAttribute("data-marker", "same page");
}

/** Let Review ask once more, and wait until it has the answer. */
async function nextCheck(page: Page, artifactId: string): Promise<void> {
  const answered = page.waitForResponse((response) =>
    new URL(response.url()).pathname === `/api/v1/artifacts/${artifactId}`
  );
  await page.clock.runFor(7_000);
  await (await answered).finished();
}

const offer = (page: Page) => page.getByRole("status").filter({hasText: "A new version is available"});

test.describe("Artifact live update", () => {
  for (const view of ["page", "review"] as const) {
    test(`PRV-009-B: an open page shows a version published elsewhere (${view})`, async ({browser}) => {
      await withFixture(browser, async (fixture) => {
        const {page} = fixture;
        const first = await publishFiles(fixture, [tracker([])]);
        await open(fixture, first, view);
        const second = await publishFiles(fixture, [tracker(["Task 9"], "<p>New section</p>")], {previous: first});
        await nextCheck(page, first.artifact.id);
        const content = artifactPage(page);
        await expect(content.getByText("New section")).toBeVisible();
        await expect(content.getByLabel("Task 9", {exact: true})).toBeChecked();
        await expect(content.locator("#status")).toHaveText("Ready");
        if (view === "page") await expect(page).toHaveURL(/view=page$/u);
        else {
          await expect(page).toHaveURL(new RegExp(`version=${second.version.id}`, "u"));
          await expect(page.getByRole("button", {name: "View history for v2, current"})).toBeVisible();
        }
        // It keeps following: a second publication arrives the same way.
        await publishFiles(fixture, [tracker(["Task 8"])], {previous: second});
        await nextCheck(page, first.artifact.id);
        await expect(content.getByLabel("Task 8", {exact: true})).toBeChecked();
      });
    });
  }

  test("PRV-009-B: an unsaved tick and the scroll position survive an update", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const tall = '<div style="height: 3000px"></div>';
      const first = await publishFiles(fixture, [tracker([], tall)]);
      await open(fixture, first, "page");
      const content = artifactPage(page);
      // Allow saving first, so that the tick below is lost only to timing.
      await content.getByLabel("Task 1", {exact: true}).check();
      await page.clock.runFor(1_000);
      await consentPrompt(page).getByRole("button", {name: "Allow saving"}).click();
      await expect(content.locator("#status")).toHaveText("Saved");
      const saved = (await savedVersions(fixture, first)).at(-1);

      await content.locator("body").evaluate(() => { document.documentElement.scrollTop = 400; });
      await mark(page);
      // Hold the check that finds the new version until just after a tick, so
      // the update arrives before the page's own save timer runs.
      const release = Promise.withResolvers<void>();
      const path = `/api/v1/artifacts/${first.artifact.id}`;
      await page.route(`**${path}?*`, async (route) => {
        await release.promise;
        await route.continue();
      }, {times: 1});
      const asked = page.waitForRequest((request) => new URL(request.url()).pathname === path);
      await page.clock.runFor(7_000);
      await asked;
      await publishFiles(fixture, [tracker(["Task 1", "Task 9"], tall)], {
        previous: {...first, version: {...first.version, id: saved?.id ?? ""}},
      });
      await content.getByLabel("Task 2", {exact: true}).dispatchEvent("click");
      release.resolve();
      await expect(content.locator("html")).not.toHaveAttribute("data-marker");
      await expect(content.getByLabel("Task 9", {exact: true})).toBeChecked();
      await expect(content.getByLabel("Task 2", {exact: true})).toBeChecked();
      await expect.poll(() => content.locator("body").evaluate(() => document.documentElement.scrollTop)).toBe(400);
      await page.clock.runFor(1_000);
      await expect.poll(() => storedTicks(fixture, first)).toEqual(["Task 1", "Task 2", "Task 9"]);
    });
  });

  test("PRV-009-B: the old page stays on screen until the new one is drawn", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const first = await publishFiles(fixture, [tracker([])]);
      await open(fixture, first, "page");
      const content = artifactPage(page);
      // Allow saving first, so that a late save would go through.
      await content.getByLabel("Task 1", {exact: true}).check();
      await page.clock.runFor(1_000);
      await consentPrompt(page).getByRole("button", {name: "Allow saving"}).click();
      await expect(content.locator("#status")).toHaveText("Saved");
      const saved = (await savedVersions(fixture, first)).at(-1);
      await mark(page);
      const before = await page.screenshot();

      const file = Promise.withResolvers<void>();
      const image = Promise.withResolvers<void>();
      const second = await publishFiles(fixture, [tracker(["Task 9"], '<img alt="" src="slow.png">')], {
        previous: {...first, version: {...first.version, id: saved?.id ?? ""}},
      });
      await page.route(`**/versions/${second.version.id}/file?*`, async (route) => {
        await file.promise;
        await route.continue();
      });
      await page.route("**/slow.png", async (route) => {
        await image.promise;
        await route.abort();
      });
      await nextCheck(page, first.artifact.id);
      const outgoing = page.locator("[inert] .as-artifact-frame");
      await expect(outgoing).toHaveCount(1);
      expect((await page.screenshot()).equals(before)).toBe(true);
      const asked = page.waitForRequest("**/slow.png");
      file.resolve();
      await asked;
      // The new page is there, but still loading behind the old one.
      await expect(content.getByLabel("Task 9", {exact: true})).toBeChecked();
      expect((await page.screenshot()).equals(before)).toBe(true);
      // Nothing the old page still does is saved, because the new one took over.
      await outgoing.contentFrame().frameLocator("iframe").getByLabel("Task 3", {exact: true}).dispatchEvent("click");
      await page.clock.runFor(1_000);
      expect(await savedVersions(fixture, first)).toHaveLength(3);
      image.resolve();
      await expect(outgoing).toHaveCount(0);
      await expect(content.locator("html")).not.toHaveAttribute("data-marker");
      expect((await page.screenshot()).equals(before)).toBe(false);
    });
  });

  test("a new version that never finishes loading still replaces the old page", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const first = await publishFiles(fixture, [tracker([])]);
      await open(fixture, first, "page");
      await page.route("**/slow.png", () => undefined);
      await publishFiles(fixture, [tracker(["Task 9"], '<img alt="" src="slow.png">')], {previous: first});
      await nextCheck(page, first.artifact.id);
      await expect(artifactPage(page).getByLabel("Task 9", {exact: true})).toBeChecked();
      await page.clock.runFor(3_000);
      await expect(page.locator("[inert] .as-artifact-frame")).toHaveCount(0);
    });
  });

  test("a new version that cannot be read shows its error", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const first = await publishFiles(fixture, [tracker([])]);
      await open(fixture, first, "page");
      const second = await publishFiles(fixture, [tracker(["Task 9"])], {previous: first});
      await page.route(`**/versions/${second.version.id}/file?*`, (route) => route.abort());
      await nextCheck(page, first.artifact.id);
      await expect(page.getByRole("heading", {name: "Preview unavailable"})).toBeVisible();
      await expect(page.locator(".as-artifact-frame")).toHaveCount(0);
    });
  });

  test("PRV-009-F: a nested frame cannot hand anything over", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const nested = `<iframe title="Nested" srcdoc="<script>
        const forge = () => parent.parent.postMessage({type: 'artifact-page', v: 1, id: 'forged' + Math.random(),
          op: 'handover', valueJson: JSON.stringify({unsaved: [['Task 13', true]], scroll: 0})}, '*');
        forge(); setInterval(forge, 20);
      </script>"></iframe>`;
      const first = await publishFiles(fixture, [tracker([], nested)]);
      await open(fixture, first, "page");
      await publishFiles(fixture, [tracker(["Task 9"])], {previous: first});
      await nextCheck(page, first.artifact.id);
      const content = artifactPage(page);
      await expect(content.getByLabel("Task 9", {exact: true})).toBeChecked();
      await expect(content.locator("#status")).toHaveText("Ready");
      await expect(content.getByLabel("Task 13", {exact: true})).not.toBeChecked();
    });
  });

  test("a page that never answers still updates", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const silent = `<script>addEventListener("message", (event) => {
        if (event.data?.type === "artifact-page-update") event.stopImmediatePropagation();
      });</script>`;
      const first = await publishFiles(fixture, [tracker([], silent)]);
      await open(fixture, first, "page");
      await publishFiles(fixture, [tracker(["Task 9"])], {previous: first});
      await nextCheck(page, first.artifact.id);
      await page.clock.runFor(1_000);
      await expect(artifactPage(page).getByLabel("Task 9", {exact: true})).toBeChecked();
    });
  });

  test("PRV-009-F: a past version that was opened on purpose stays", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const first = await publishFiles(fixture, [tracker(["Task 1"])]);
      const second = await publishFiles(fixture, [tracker(["Task 2"])], {previous: first});
      await open(fixture, first, "review");
      await mark(page);
      await publishFiles(fixture, [tracker(["Task 3"])], {previous: second});
      await page.clock.runFor(21_000);
      await expectSamePage(page);
      await expect(offer(page)).toHaveCount(0);
    });
  });

  test("PRV-009-F: open comments turn the update into an offer", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const first = await publishFiles(fixture, [tracker([])]);
      await createThreadOverApi(fixture, {
        artifactId: first.artifact.id, body: "Still open", idempotencyKey: "live-update-open-thread",
        path: "index.html", versionId: first.version.id,
      });
      await open(fixture, first, "review");
      await expect(page.getByText("Still open")).toBeVisible();
      await mark(page);
      await publishFiles(fixture, [tracker(["Task 9"])], {previous: first});
      await nextCheck(page, first.artifact.id);
      await expect(offer(page)).toBeVisible();
      await expectSamePage(page);
      await expect(page.getByText("Still open")).toBeVisible();
      await offer(page).getByRole("button", {name: "Show it"}).click();
      await expect(artifactPage(page).getByLabel("Task 9", {exact: true})).toBeChecked();
      await expect(offer(page)).toHaveCount(0);
    });
  });

  test("PRV-009-F: a comment being written holds the update until it is closed", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const first = await publishFiles(fixture, [tracker([])]);
      await open(fixture, first, "review");
      await page.getByRole("button", {name: "Annotate mode"}).click();
      await artifactPage(page).getByRole("heading", {name: "Tracker"}).click();
      const comment = page.getByRole("textbox", {name: "Comment on selection"});
      await comment.fill("Half a thought");
      await mark(page);
      await publishFiles(fixture, [tracker(["Task 9"])], {previous: first});
      await nextCheck(page, first.artifact.id);
      await expectSamePage(page);
      await expect(comment).toHaveValue("Half a thought");
      await comment.fill("");
      await comment.press("Escape");
      await expect(artifactPage(page).getByLabel("Task 9", {exact: true})).toBeChecked();
    });
  });

  test("a page's own save does not reload it, even when a check spans the save", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const published = await publishFiles(fixture, [tracker([])]);
      await open(fixture, published, "page");
      await mark(page);
      const content = artifactPage(page);
      const release = Promise.withResolvers<void>();
      // The first check reads the old version and answers only after the save.
      await page.route(`**/api/v1/artifacts/${published.artifact.id}?*`, async (route) => {
        const response = await route.fetch();
        await release.promise;
        await route.fulfill({response});
      }, {times: 1});
      const asked = page.waitForRequest((request) =>
        new URL(request.url()).pathname === `/api/v1/artifacts/${published.artifact.id}`
      );
      await page.clock.runFor(7_000);
      await asked;
      await content.getByLabel("Task 1", {exact: true}).check();
      await page.clock.runFor(1_000);
      await consentPrompt(page).getByRole("button", {name: "Allow saving"}).click();
      await expect(content.locator("#status")).toHaveText("Saved");
      release.resolve();
      await nextCheck(page, published.artifact.id);
      await nextCheck(page, published.artifact.id);
      await expectSamePage(page);
      await expect(content.getByLabel("Task 1", {exact: true})).toBeChecked();
      expect(await savedVersions(fixture, published)).toHaveLength(2);
      expect(await storedTicks(fixture, published)).toEqual(["Task 1"]);
    });
  });

  test("a declined save turns the update into an offer when the page hands nothing over", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const silent = `<script>addEventListener("message", (event) => {
        if (event.data?.type === "artifact-page-update") event.stopImmediatePropagation();
      });</script>`;
      const first = await publishFiles(fixture, [tracker([], silent)]);
      await open(fixture, first, "page");
      const content = artifactPage(page);
      await content.getByLabel("Task 1", {exact: true}).check();
      await page.clock.runFor(1_000);
      await consentPrompt(page).getByRole("button", {name: "Not now"}).click();
      await expect(content.locator("#status")).toHaveText("Not saved: declined");
      await publishFiles(fixture, [tracker(["Task 9"])], {previous: first});
      await nextCheck(page, first.artifact.id);
      await page.clock.runFor(1_000);
      await expect(offer(page)).toBeVisible();
      await expect(content.getByLabel("Task 1", {exact: true})).toBeChecked();
      await offer(page).getByRole("button", {name: "Show it"}).click();
      await page.clock.runFor(1_000);
      await expect(content.getByLabel("Task 9", {exact: true})).toBeChecked();
    });
  });

  test("an update keeps a declined change on the page without asking again", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const first = await publishFiles(fixture, [tracker([])]);
      await open(fixture, first, "page");
      const content = artifactPage(page);
      await content.getByLabel("Task 1", {exact: true}).check();
      await page.clock.runFor(1_000);
      await consentPrompt(page).getByRole("button", {name: "Not now"}).click();
      await expect(content.locator("#status")).toHaveText("Not saved: declined");
      await publishFiles(fixture, [tracker(["Task 9"])], {previous: first});
      await nextCheck(page, first.artifact.id);
      await expect(content.getByLabel("Task 9", {exact: true})).toBeChecked();
      await expect(content.getByLabel("Task 1", {exact: true})).toBeChecked();
      await page.clock.runFor(1_000);
      await expect(content.locator("#status")).toHaveText("Not saved: declined");
      await expect(consentPrompt(page)).toHaveCount(0);
      // Opening the page again is a new visit, so it may ask again.
      await page.reload();
      await content.getByLabel("Task 1", {exact: true}).check();
      await page.clock.runFor(1_000);
      await expect(consentPrompt(page)).toBeVisible();
    });
  });

  test("a declined save does not carry over to another artifact", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const silent = `<script>addEventListener("message", (event) => {
        if (event.data?.type === "artifact-page-update") event.stopImmediatePropagation();
      });</script>`;
      const first = await publishFiles(fixture, [tracker([], silent)], {name: "First tracker"});
      await publishFiles(fixture, [tracker([])], {mode: "interact", name: "Second tracker"});
      await open(fixture, first, "review");
      const content = artifactPage(page);
      await content.getByLabel("Task 1", {exact: true}).check();
      await page.clock.runFor(1_000);
      await consentPrompt(page).getByRole("button", {name: "Not now"}).click();
      await expect(content.locator("#status")).toHaveText("Not saved: declined");
      await publishFiles(fixture, [tracker(["Task 9"], silent)], {previous: first});
      await nextCheck(page, first.artifact.id);
      await page.clock.runFor(1_000);
      await expect(offer(page)).toBeVisible();
      await page.getByRole("button", {name: /Second tracker/u}).first().click();
      await expect(page.getByRole("heading", {name: "Second tracker"})).toBeVisible();
      await expect(content.locator("#status")).toHaveText("Ready");
      await content.getByLabel("Task 2", {exact: true}).check();
      await page.clock.runFor(1_000);
      await expect(consentPrompt(page)).toBeVisible();
    });
  });

  test("an open dialog holds the update, so it still confirms what it shows", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const first = await publishFiles(fixture, [tracker([])]);
      await open(fixture, first, "review");
      await mark(page);
      await page.getByRole("button", {name: "Share", exact: true}).click();
      await expect(page.getByRole("dialog", {name: "Share artifact"})).toBeVisible();
      await publishFiles(fixture, [tracker(["Task 9"])], {previous: first});
      await nextCheck(page, first.artifact.id);
      await nextCheck(page, first.artifact.id);
      await expectSamePage(page);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog", {name: "Share artifact"})).toHaveCount(0);
      await nextCheck(page, first.artifact.id);
      await page.clock.runFor(1_000);
      await expect(artifactPage(page).getByLabel("Task 9", {exact: true})).toBeChecked();
    });
  });

  test("a second or late handover changes nothing, and the new version loads once", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const talkative = `<script>addEventListener("message", (event) => {
        if (event.data?.type !== "artifact-page-update") return;
        event.stopImmediatePropagation();
        const answer = (task) => parent.postMessage({type: "artifact-page", v: 1, id: task, op: "handover",
          valueJson: JSON.stringify({scroll: 0, unsaved: [[task, true]]})}, "*");
        answer("Task 5");
        answer("Task 6");
        setTimeout(answer, 700, "Task 7");
      });</script>`;
      const first = await publishFiles(fixture, [tracker([], talkative)]);
      await open(fixture, first, "page");
      const second = await publishFiles(fixture, [tracker(["Task 9"])], {previous: first});
      let loads = 0;
      page.on("request", (request) => {
        if (new URL(request.url()).pathname.endsWith(`/versions/${second.version.id}/file`)) loads += 1;
      });
      await nextCheck(page, first.artifact.id);
      const content = artifactPage(page);
      await expect(content.getByLabel("Task 5", {exact: true})).toBeChecked();
      await expect(content.getByLabel("Task 6", {exact: true})).not.toBeChecked();
      await expect(content.getByLabel("Task 7", {exact: true})).not.toBeChecked();
      expect(loads).toBe(1);
    });
  });

  test("a failed check or a deleted artifact leaves the page alone", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const published = await publishFiles(fixture, [tracker(["Task 9"])]);
      await open(fixture, published, "page");
      await mark(page);
      await page.route(`**/api/v1/artifacts/${published.artifact.id}?*`, (route) => route.abort(), {times: 1});
      await page.clock.runFor(7_000);
      const deleted = await fetch(
        `${fixture.server.baseUrl}/api/v1/artifacts/${published.artifact.id}?projectId=prj_default`,
        {
          body: JSON.stringify({expectedCurrentVersionId: published.version.id}),
          headers: apiHeaders(fixture.installation, "live-update-delete-artifact"),
          method: "DELETE",
        },
      );
      expect(deleted.ok).toBe(true);
      await nextCheck(page, published.artifact.id);
      await expectSamePage(page);
      await expect(page.getByRole("alert")).toHaveCount(0);
    });
  });

  test("making an older version current updates the page", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const first = await publishFiles(fixture, [tracker(["Task 1"])]);
      const second = await publishFiles(fixture, [tracker(["Task 2"])], {previous: first});
      await open(fixture, second, "page");
      const restored = await fetch(
        `${fixture.server.baseUrl}/api/v1/artifacts/${first.artifact.id}/restore?projectId=prj_default`,
        {
          body: JSON.stringify({expectedCurrentVersionId: second.version.id, versionId: first.version.id}),
          headers: apiHeaders(fixture.installation, "live-update-restore-version"),
          method: "POST",
        },
      );
      expect(restored.ok).toBe(true);
      await nextCheck(page, first.artifact.id);
      await expect(artifactPage(page).getByLabel("Task 1", {exact: true})).toBeChecked();
      await expect(artifactPage(page).getByLabel("Task 2", {exact: true})).not.toBeChecked();
    });
  });

  test("a hidden tab asks nothing, and asks at once when it returns", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const published = await publishFiles(fixture, [tracker([])]);
      await open(fixture, published, "page");
      const show = (hidden: boolean) => page.evaluate((value) => {
        Object.defineProperty(document, "hidden", {configurable: true, value});
        document.dispatchEvent(new Event("visibilitychange"));
      }, hidden);
      await show(true);
      let asked = 0;
      page.on("request", (request) => {
        if (new URL(request.url()).pathname === `/api/v1/artifacts/${published.artifact.id}`) asked += 1;
      });
      await page.clock.runFor(30_000);
      expect(asked).toBe(0);
      await show(false);
      await expect.poll(() => asked).toBe(1);
    });
  });
});
