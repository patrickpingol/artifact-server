import {readFileSync} from "node:fs";

import {expect, test, type Browser, type Page} from "@playwright/test";
import {z} from "zod";

import type {PublishResponse, TestSiteFile} from "../support/publishing.js";
import {
  localLogin,
  startBrowserFixture,
  stopBrowserFixture,
  type BrowserFixture,
} from "./browser-fixture.js";
import {publishFiles} from "./review-files-fixture.js";

/** The script of the documented example, so the page authors copy is the one tested. */
const trackerScript = /```html\n[\s\S]*?<script>\n([\s\S]*?)<\/script>\n[\s\S]*?```/u
  .exec(readFileSync("docs/review-mode.md", "utf8"))?.[1] ?? "";

/** A tracker that saves its ticks and remembers its filter, as an author would write it. */
function tracker(done: readonly string[], extra = ""): TestSiteFile {
  const tasks = Array.from({length: 40}, (_, index) => `Task ${index + 1}`);
  return htmlPage("index.html", `<!doctype html><html lang="en">
    <title>Tracker</title>
    <style>#scroller { height: 200px; overflow: auto; }</style>
    <h1>Tracker</h1>
    <label>Show <select id="filter"><option value="all">All</option><option value="open">Open</option></select></label>
    <p id="status">Starting</p>
    <div id="scroller"><ul id="tasks">${tasks.map((task) =>
      `<li><label><input type="checkbox" value="${task}">${task}</label></li>`).join("")}</ul></div>
    <script type="application/json" id="artifact-state">${JSON.stringify({done})}</script>
    ${extra}
    <script>${trackerScript}</script></html>`);
}

function htmlPage(path: string, html: string): TestSiteFile {
  return {bytes: new TextEncoder().encode(html), mediaType: "text/html; charset=utf-8", path};
}

function artifactPage(page: Page) {
  return page.frameLocator(".as-artifact-frame").frameLocator("iframe");
}

function consentPrompt(page: Page) {
  return page.getByRole("dialog", {name: "Let this page save changes to this artifact as you?"});
}

async function openReview(fixture: BrowserFixture, published: PublishResponse): Promise<void> {
  await fixture.page.goto(
    `${fixture.server.baseUrl}/review?project=prj_default&artifact=${published.artifact.id}&version=${published.version.id}`,
  );
}

const versionListSchema = z.object({
  versions: z.array(z.object({version: z.object({id: z.string(), number: z.number()})})),
});

async function savedVersions(fixture: BrowserFixture, published: PublishResponse) {
  const response = await fixture.context.request.get(
    `${fixture.server.baseUrl}/api/v1/artifacts/${published.artifact.id}/versions?projectId=prj_default`,
  );
  const {versions} = versionListSchema.parse(await response.json());
  return versions.map(({version}) => version).toSorted((left, right) => left.number - right.number);
}

/** The tasks ticked in the newest stored version. */
async function storedTicks(fixture: BrowserFixture, published: PublishResponse): Promise<readonly string[]> {
  const latest = (await savedVersions(fixture, published)).at(-1);
  const response = await fixture.context.request.get(
    `${fixture.server.baseUrl}/api/v1/artifacts/${published.artifact.id}/versions/${latest?.id}/file?projectId=prj_default&path=index.html`,
  );
  const state = /id="artifact-state">(.*?)<\/script>/u.exec(await response.text())?.[1] ?? "";
  return z.object({done: z.array(z.string())}).parse(JSON.parse(state)).done.toSorted();
}

async function withFixture(browser: Browser, run: (fixture: BrowserFixture) => Promise<void>): Promise<void> {
  const fixture = await startBrowserFixture(browser);
  try {
    await localLogin(fixture);
    await run(fixture);
  } finally {
    await stopBrowserFixture(fixture);
  }
}

test.describe("Artifact page save", () => {
  test("PRV-007-B: a page saves itself in place with the viewer's consent and remembers its filter", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const published = await publishFiles(fixture, [tracker([])], {mode: "interact"});
      await openReview(fixture, published);
      const content = artifactPage(page);
      await expect(content.locator("#status")).toHaveText("Ready");
      await content.locator("body").evaluate(() => { document.documentElement.dataset["marker"] = "same page"; });
      const box = content.getByLabel("Task 30", {exact: true});
      await box.scrollIntoViewIfNeeded();
      const scroller = content.locator("#scroller");
      const scrolled = await scroller.evaluate((element) => element.scrollTop);
      expect(scrolled).toBeGreaterThan(0);

      await box.check();
      await consentPrompt(page).getByRole("button", {name: "Allow saving"}).click();
      await expect(content.locator("#status")).toHaveText("Saved");
      await expect(page.getByRole("button", {name: "View history for v2, current"})).toBeVisible();
      const [, second] = await savedVersions(fixture, published);
      await expect.poll(() => new URL(page.url()).searchParams.get("version")).toBe(second?.id);
      await expect(content.locator("html")).toHaveAttribute("data-marker", "same page");
      expect(await scroller.evaluate((element) => element.scrollTop)).toBe(scrolled);

      await content.getByLabel("Task 31", {exact: true}).check();
      await expect.poll(() => storedTicks(fixture, published)).toEqual(["Task 30", "Task 31"]);
      await expect(consentPrompt(page)).toHaveCount(0);
      await content.locator("#filter").selectOption("open");
      await expect(content.getByLabel("Task 30", {exact: true})).toBeHidden();

      await expect.poll(() => new URL(page.url()).searchParams.get("version")).not.toBe(second?.id);
      await page.reload();
      await expect(content.locator("#status")).toHaveText("Ready");
      await expect(content.locator("html")).not.toHaveAttribute("data-marker");
      await expect(content.locator("#filter")).toHaveValue("open");
      await expect(content.getByLabel("Task 30", {exact: true})).toBeChecked();
      expect(await savedVersions(fixture, published)).toHaveLength(3);

      // The version the page was first opened at is still a separate, past version.
      await page.getByRole("button", {name: "View history for v3, current"}).click();
      await page.locator(".as-version-list li").filter({hasText: "Version 1"})
        .getByRole("button", {name: /Version 1/u}).first().click();
      await expect(content.locator("#status")).toHaveText("Read only");
      await expect(content.getByLabel("Task 30", {exact: true})).not.toBeChecked();
    });
  });

  test("PRV-007-B: selecting the version a saved page was opened at shows that version's bytes", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const published = await publishFiles(fixture, [tracker([])], {mode: "interact"});
      await openReview(fixture, published);
      const content = artifactPage(page);
      await content.getByLabel("Task 1", {exact: true}).check();
      await consentPrompt(page).getByRole("button", {name: "Allow saving"}).click();
      await page.getByRole("button", {name: "View history for v2, current"}).click();
      await page.locator(".as-version-list li").filter({hasText: "Version 1"})
        .getByRole("button", {name: /Version 1/u}).first().click();
      await expect(content.locator("#status")).toHaveText("Read only");
      await expect(content.getByLabel("Task 1", {exact: true})).not.toBeChecked();
    });
  });

  test("PRV-007-F: declining publishes nothing, and the page asks again only after a reload", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const published = await publishFiles(fixture, [tracker([], `<ul id="refusals"></ul><script>
        addEventListener("message", ({data}) => {
          if (data?.result?.status === "refused") document.querySelector("#refusals").append(document.createElement("li"));
        });
      </script>`)], {mode: "interact"});
      await openReview(fixture, published);
      const content = artifactPage(page);
      await content.getByLabel("Task 1", {exact: true}).check();
      await consentPrompt(page).getByRole("button", {name: "Not now"}).click();
      await expect(content.locator("#status")).toHaveText("Not saved: declined");
      await content.getByLabel("Task 2", {exact: true}).check();
      await expect(content.locator("#refusals li")).toHaveCount(2);
      await expect(content.locator("#status")).toHaveText("Not saved: declined");
      await expect(consentPrompt(page)).toHaveCount(0);
      await page.reload();
      await content.getByLabel("Task 1", {exact: true}).check();
      await expect(consentPrompt(page)).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(content.locator("#status")).toHaveText("Not saved: declined");
      expect(await savedVersions(fixture, published)).toHaveLength(1);
    });
  });

  test("PRV-007-F: a past version cannot save over the current one", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const first = await publishFiles(fixture, [tracker([])], {mode: "interact"});
      await publishFiles(fixture, [tracker(["Task 9"])], {previous: first});
      await openReview(fixture, first);
      const content = artifactPage(page);
      await expect(content.locator("#status")).toHaveText("Read only");
      await content.getByLabel("Task 1", {exact: true}).check();
      await expect(content.locator("#status")).toHaveText("Not saved: past_version");
      await expect(consentPrompt(page)).toHaveCount(0);
      expect(await savedVersions(fixture, first)).toHaveLength(2);
      expect(await storedTicks(fixture, first)).toEqual(["Task 9"]);
    });
  });

  test("PRV-007-F: an artifact with a second file is unsupported", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const published = await publishFiles(
        fixture, [tracker([]), htmlPage("notes.html", "<!doctype html><title>Notes</title>")], {mode: "interact"},
      );
      await openReview(fixture, published);
      const content = artifactPage(page);
      await content.getByLabel("Task 1", {exact: true}).check();
      await expect(content.locator("#status")).toHaveText("Not saved: unsupported");
      expect(await savedVersions(fixture, published)).toHaveLength(1);
    });
  });

  test("PRV-007-F: a nested frame cannot save, and the page stays sandboxed without API access", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const forged = `<script>
        const forge = (op, fields) => parent.parent.postMessage({type: "artifact-page", v: 1, id: "forged-" + op, op, ...fields}, "*");
        addEventListener("message", ({data}) => {
          if (data?.type === "artifact-page-reply") parent.postMessage("nested frame got a reply", "*");
        });
        forge("load", {});
        forge("remember", {valueJson: '{"filter":"open"}'});
        forge("save", {stateJson: '{"done":["Task 13"]}'});
        parent.postMessage("nested frame forged", "*");
      </script>`;
      const published = await publishFiles(fixture, [tracker([], `<ul id="log"></ul><p id="fetch"></p>
        <script>
          addEventListener("message", ({data}) => {
            if (typeof data !== "string") return;
            document.querySelector("#log").append(Object.assign(document.createElement("li"), {textContent: data}));
          });
          fetch("${fixture.server.baseUrl}/api/v1/session", {credentials: "include"})
            .then((response) => response.text())
            .then(() => { document.querySelector("#fetch").textContent = "read"; })
            .catch(() => { document.querySelector("#fetch").textContent = "blocked"; });
        </script>
        <iframe title="Nested" srcdoc="${forged.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}"></iframe>`)], {mode: "interact"});
      await openReview(fixture, published);
      const content = artifactPage(page);
      await expect(content.locator("#log")).toHaveText("nested frame forged");
      await expect(content.locator("#fetch")).toHaveText("blocked");
      await expect(page.frameLocator(".as-artifact-frame").locator("iframe")).toHaveAttribute("sandbox", "allow-scripts");
      // The page's own request, sent after the forged ones, is answered.
      await content.locator("#filter").selectOption("all");
      await content.getByLabel("Task 1", {exact: true}).check();
      await consentPrompt(page).getByRole("button", {name: "Not now"}).click();
      await expect(content.locator("#status")).toHaveText("Not saved: declined");
      await expect(content.locator("#log li")).toHaveCount(1);
      expect(await savedVersions(fixture, published)).toHaveLength(1);
      await page.reload();
      await expect(content.locator("#status")).toHaveText("Ready");
      await expect(content.locator("#filter")).toHaveValue("all");
    });
  });

  test("a version published while the page is open keeps both changes", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const first = await publishFiles(fixture, [tracker([])], {mode: "interact"});
      await openReview(fixture, first);
      const content = artifactPage(page);
      await expect(content.locator("#status")).toHaveText("Ready");
      await publishFiles(fixture, [tracker(["Task 9"])], {previous: first});
      await content.getByLabel("Task 1", {exact: true}).check();
      await consentPrompt(page).getByRole("button", {name: "Allow saving"}).click();
      await expect(content.locator("#status")).toHaveText("Saved");
      await expect(content.getByLabel("Task 9", {exact: true})).toBeChecked();
      expect(await savedVersions(fixture, first)).toHaveLength(3);
      expect(await storedTicks(fixture, first)).toEqual(["Task 1", "Task 9"]);
      await expect(page.getByRole("button", {name: "View history for v3, current"})).toBeVisible();
    });
  });

  test("a change made just before switching to Annotate is saved", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const published = await publishFiles(fixture, [tracker([])], {mode: "interact"});
      await openReview(fixture, published);
      const content = artifactPage(page);
      await content.getByLabel("Task 1", {exact: true}).check();
      await page.getByRole("button", {name: "Annotate mode"}).click();
      await consentPrompt(page).getByRole("button", {name: "Allow saving"}).click();
      await expect(content.locator("#status")).toHaveText("Saved");
      await expect(page.getByRole("button", {name: "Annotate mode"})).toHaveAttribute("aria-pressed", "true");
      expect(await storedTicks(fixture, published)).toEqual(["Task 1"]);
    });
  });

  test("a failed commit is reported, and the next change saves both", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const published = await publishFiles(fixture, [tracker([])], {mode: "interact"});
      await page.route("**/api/v1/uploads/*/commit?*", (route) => route.abort(), {times: 1});
      await openReview(fixture, published);
      const content = artifactPage(page);
      await content.getByLabel("Task 1", {exact: true}).check();
      await consentPrompt(page).getByRole("button", {name: "Allow saving"}).click();
      await expect(content.locator("#status")).toHaveText("Not saved");
      expect(await savedVersions(fixture, published)).toHaveLength(1);
      await content.getByLabel("Task 2", {exact: true}).check();
      await expect(content.locator("#status")).toHaveText("Saved");
      expect(await storedTicks(fixture, published)).toEqual(["Task 1", "Task 2"]);
    });
  });

  test("an expired session is reported without losing the page, and the next change saves both", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const published = await publishFiles(fixture, [tracker([])], {mode: "interact"});
      await openReview(fixture, published);
      const content = artifactPage(page);
      await expect(content.locator("#status")).toHaveText("Ready");
      // Background comment refreshes notice the expiry on their own schedule.
      await page.route("**/comments?*", (route) => route.abort());
      await fixture.context.clearCookies();
      await content.getByLabel("Task 1", {exact: true}).check();
      await expect(content.locator("#status")).toHaveText("Not saved");
      await content.getByLabel("Task 2", {exact: true}).check();
      await consentPrompt(page).getByRole("button", {name: "Allow saving"}).click();
      await expect(content.locator("#status")).toHaveText("Saved");
      expect(await storedTicks(fixture, published)).toEqual(["Task 1", "Task 2"]);
    });
  });

  test("a background refresh that finds the session expired keeps the page and its changes", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const published = await publishFiles(fixture, [tracker([])], {mode: "interact"});
      await openReview(fixture, published);
      const content = artifactPage(page);
      await content.getByLabel("Task 1", {exact: true}).check();
      await consentPrompt(page).getByRole("button", {name: "Not now"}).click();
      await expect(content.locator("#status")).toHaveText("Not saved: declined");
      await fixture.context.clearCookies();
      const renewed = page.waitForResponse((response) => response.url().endsWith("/auth/local-owner"));
      expect((await renewed).ok()).toBe(true);
      await expect(content.getByLabel("Task 1", {exact: true})).toBeChecked();
      await expect(content.locator("#status")).toHaveText("Not saved: declined");
    });
  });

  test("an expired team session asks for sign-in beside the page, and the next change saves both", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const published = await publishFiles(fixture, [tracker([])], {mode: "interact"});
      await page.route("**/auth/context", (route) => route.fulfill({
        json: {accessMode: "private_team", login: {kind: "oidc"}},
      }));
      await openReview(fixture, published);
      const content = artifactPage(page);
      await expect(content.locator("#status")).toHaveText("Ready");
      const cookies = await fixture.context.cookies();
      await fixture.context.clearCookies();
      await content.getByLabel("Task 1", {exact: true}).check();
      await expect(content.locator("#status")).toHaveText("Not saved");
      const notice = page.getByRole("alert").filter({hasText: "Your session expired"});
      await expect(notice.getByRole("link", {name: "Sign in"})).toHaveAttribute("target", "_blank");
      await expect(content.getByLabel("Task 1", {exact: true})).toBeChecked();
      // Signing in from the other tab restores this browser's session.
      await fixture.context.addCookies(cookies);
      await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await expect(notice).toHaveCount(0);
      await content.getByLabel("Task 2", {exact: true}).check();
      await consentPrompt(page).getByRole("button", {name: "Allow saving"}).click();
      await expect(content.locator("#status")).toHaveText("Saved");
      expect(await storedTicks(fixture, published)).toEqual(["Task 1", "Task 2"]);
    });
  });

  test("PRV-007-F: a page cannot save as another person who signed in from a different tab", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const published = await publishFiles(fixture, [tracker([])], {mode: "interact"});
      await openReview(fixture, published);
      const content = artifactPage(page);
      await content.getByLabel("Task 1", {exact: true}).check();
      await consentPrompt(page).getByRole("button", {name: "Allow saving"}).click();
      await expect(content.locator("#status")).toHaveText("Saved");
      await page.route("**/api/v1/session", async (route) => {
        const response = await route.fetch();
        const session = z.looseObject({principal: z.looseObject({id: z.string()})}).parse(await response.json());
        await route.fulfill({
          json: {...session, principal: {...session.principal, id: "member_someone_else"}},
          response,
        });
      });
      const restarted = page.waitForResponse((response) => response.url().endsWith("/auth/context"), {timeout: 10_000});
      await content.getByLabel("Task 2", {exact: true}).check();
      await restarted;
      // Review opened again for the other person, who has not allowed saving.
      await expect(content.locator("#status")).toHaveText("Ready");
      await expect(content.getByLabel("Task 2", {exact: true})).not.toBeChecked();
      expect(await savedVersions(fixture, published)).toHaveLength(2);
      await content.getByLabel("Task 3", {exact: true}).check();
      await expect(consentPrompt(page)).toBeVisible();
      expect(await storedTicks(fixture, published)).toEqual(["Task 1"]);
    });
  });

  test("a save that lands while a comment is being written leaves the comment open", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const published = await publishFiles(fixture, [tracker([])], {mode: "interact"});
      const release = Promise.withResolvers<void>();
      await page.route("**/api/v1/uploads/*/commit?*", async (route) => {
        await release.promise;
        await route.continue();
      });
      await openReview(fixture, published);
      const content = artifactPage(page);
      await content.getByLabel("Task 1", {exact: true}).check();
      await consentPrompt(page).getByRole("button", {name: "Allow saving"}).click();
      await page.getByRole("button", {name: "Annotate mode"}).click();
      await content.getByRole("heading", {name: "Tracker"}).click();
      const comment = page.getByRole("textbox", {name: "Comment on selection"});
      await comment.fill("Half a thought");
      release.resolve();
      await expect(content.locator("#status")).toHaveText("Saved");
      await expect(comment).toHaveValue("Half a thought");
      await comment.press("End");
      await comment.pressSequentially(", finished");
      await page.getByRole("button", {name: "Post comment"}).click();
      await expect(page.getByRole("button", {name: "View history for v2, current"})).toBeVisible();
      await expect(content.getByLabel("Task 1", {exact: true})).toBeChecked();
      const response = await fixture.context.request.get(
        `${fixture.server.baseUrl}/api/v1/artifacts/${published.artifact.id}/comments?projectId=prj_default&versionId=${published.version.id}`,
      );
      expect(await response.text()).toContain("Half a thought, finished");
    });
  });

  test("a merged save offers the page another author updated", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const first = await publishFiles(fixture, [tracker([])], {mode: "interact"});
      await openReview(fixture, first);
      const content = artifactPage(page);
      await expect(content.locator("#status")).toHaveText("Ready");
      await publishFiles(fixture, [tracker(["Task 9"], "<p>New section</p>")], {previous: first});
      await content.getByLabel("Task 1", {exact: true}).check();
      await consentPrompt(page).getByRole("button", {name: "Allow saving"}).click();
      await expect(content.locator("#status")).toHaveText("Saved");
      await expect(content.getByText("New section")).toHaveCount(0);
      await page.getByRole("button", {name: "Show the updated page"}).click();
      await expect(content.getByText("New section")).toBeVisible();
      await expect(content.getByLabel("Task 1", {exact: true})).toBeChecked();
      await expect(page.getByRole("button", {name: "Show the updated page"})).toHaveCount(0);
    });
  });

  test("turning page saving off in Details makes the next save ask again", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const published = await publishFiles(fixture, [tracker([])], {mode: "interact"});
      await openReview(fixture, published);
      const content = artifactPage(page);
      await page.getByRole("tab", {name: "Details"}).click();
      await expect(page.getByText("Page saving")).toHaveCount(0);
      await content.getByLabel("Task 1", {exact: true}).check();
      await consentPrompt(page).getByRole("button", {name: "Allow saving"}).click();
      await expect(content.locator("#status")).toHaveText("Saved");
      await expect(page.getByText("Page saving")).toBeVisible();
      await page.getByRole("button", {name: "Turn off page saving"}).click();
      await expect(page.getByText("Page saving")).toHaveCount(0);
      await content.getByLabel("Task 2", {exact: true}).check();
      await expect(consentPrompt(page)).toBeVisible();
      expect(await savedVersions(fixture, published)).toHaveLength(2);
    });
  });
});
