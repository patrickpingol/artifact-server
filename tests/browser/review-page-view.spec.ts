import {expect, test, type Page} from "@playwright/test";

import {pageViewHref} from "../../apps/web/src/review/review-routes.js";
import type {PublishResponse} from "../support/publishing.js";
import {apiHeaders} from "../support/runtime-harness.js";
import type {BrowserFixture} from "./browser-fixture.js";
import {createThreadOverApi} from "./comment-api.js";
import {
  artifactPage, consentPrompt, savedVersions, storedTicks, tracker, withFixture,
} from "./page-save-fixture.js";
import {htmlFile, publishFiles} from "./review-files-fixture.js";
import {expectedToolNames, installFakeModelContext, registeredToolNames} from "./webmcp-fake.js";

function pageViewUrl(fixture: BrowserFixture, published: PublishResponse): string {
  return `${fixture.server.baseUrl}${pageViewHref("prj_default", published.artifact.id)}`;
}

/** The published Review address, with Review's controls instead of full screen. */
async function openWorkspace(fixture: BrowserFixture, published: PublishResponse): Promise<void> {
  const review = new URL(published.links.review);
  review.searchParams.delete("view");
  await fixture.page.goto(review.href);
}

async function openInNewTab(fixture: BrowserFixture): Promise<Page> {
  const [opened] = await Promise.all([
    fixture.context.waitForEvent("page"),
    fixture.page.getByRole("button", {name: "Open in a new tab"}).click(),
  ]);
  return opened;
}

/** Everything a person could press or read in Review itself, outside the page. */
async function expectOnlyThePage(page: Page): Promise<void> {
  await expect(page.locator(".as-artifact-frame")).toBeVisible();
  await expect(page.getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("link")).toHaveCount(0);
  await expect(page.getByRole("toolbar")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("textbox")).toHaveCount(0);
}

test.describe("Artifact page view", () => {
  test("PRV-008-B: a page opened on its own saves and always shows the current version", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const published = await publishFiles(fixture, [tracker([])], {mode: "annotate", name: "Launch tracker"});
      const address = pageViewUrl(fixture, published);
      await page.goto(address);
      const content = artifactPage(page);
      await expect(content.locator("#status")).toHaveText("Ready");
      await expect(page).toHaveTitle("Launch tracker");
      await content.getByLabel("Task 1", {exact: true}).check();
      await consentPrompt(page).getByRole("button", {name: "Allow saving"}).click();
      await expect(content.locator("#status")).toHaveText("Saved");
      expect(await storedTicks(fixture, published)).toEqual(["Task 1"]);
      expect(page.url()).toBe(address);

      const saved = (await savedVersions(fixture, published)).at(-1);
      await publishFiles(fixture, [tracker(["Task 1", "Task 9"])], {
        previous: {...published, version: {...published.version, id: saved?.id ?? ""}},
      });
      await page.reload();
      await expect(content.locator("#status")).toHaveText("Ready");
      await expect(content.getByLabel("Task 9", {exact: true})).toBeChecked();
      expect(page.url()).toBe(address);

      // An address someone edited still opens the current version, ready to use.
      await page.goto(`${address}&version=${published.version.id}&mode=annotate`);
      await expect(content.locator("#status")).toHaveText("Ready");
      await expect(content.getByLabel("Task 9", {exact: true})).toBeChecked();
      await expect(page).toHaveURL(address);
    });
  });

  test("PRV-008-F: the page view offers no Review controls, comments or shortcuts", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const published = await publishFiles(fixture, [tracker([])], {mode: "annotate"});
      await createThreadOverApi(fixture, {
        anchor: {htmlAnchor: {selector: "h1", tagName: "H1"}, originalText: "Tracker"},
        artifactId: published.artifact.id, body: "Rename this", idempotencyKey: "page-view-thread",
        path: "index.html", versionId: published.version.id,
      });
      const content = artifactPage(page);
      // The comment is drawn in Review, so its absence below means something.
      await page.goto(published.links.review);
      await expect(content.locator("[data-plannotator-marker]")).toBeVisible();

      const address = pageViewUrl(fixture, published);
      await page.goto(address);
      await expect(content.locator("#status")).toHaveText("Ready");
      await expectOnlyThePage(page);
      await expect(content.locator("[data-plannotator-marker]")).toHaveCount(0);

      await content.getByRole("heading", {name: "Tracker"}).dblclick();
      await expectOnlyThePage(page);
      await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
      await ["f", "c", "]", "[", "/", "?", "j", "Escape", "ControlOrMeta+\\"].reduce(async (pressed, key) => {
        await pressed;
        await page.keyboard.press(key);
      }, Promise.resolve());
      await expectOnlyThePage(page);
      expect(page.url()).toBe(address);
      await content.getByLabel("Task 1", {exact: true}).check();
      await expect(consentPrompt(page)).toBeVisible();
    });
  });

  test("PRV-008-B: the new-tab button opens a page that saves in the page view", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const published = await publishFiles(fixture, [tracker([])], {mode: "annotate"});
      await openWorkspace(fixture, published);
      await expect(artifactPage(page).locator("#status")).toHaveText("Ready");
      const opened = await openInNewTab(fixture);
      await expect(opened).toHaveURL(pageViewUrl(fixture, published));
      const content = artifactPage(opened);
      await content.getByLabel("Task 1", {exact: true}).check();
      await consentPrompt(opened).getByRole("button", {name: "Allow saving"}).click();
      await expect(content.locator("#status")).toHaveText("Saved");
      expect(await storedTicks(fixture, published)).toEqual(["Task 1"]);
      expect(await opened.evaluate(() => window.opener === null)).toBe(true);
    });
  });

  test("PRV-008-F: the new-tab button keeps opening every other page raw", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const plain = await publishFiles(fixture, [htmlFile("index.html", "Plain page")], {mode: "interact"});
      await openWorkspace(fixture, plain);
      await expect(artifactPage(page).getByRole("heading", {name: "Plain page"})).toBeVisible();
      const opened = await openInNewTab(fixture);
      await expect(opened).toHaveURL(plain.links.version);

      const first = await publishFiles(fixture, [tracker([])], {mode: "interact"});
      const second = await publishFiles(fixture, [tracker(["Task 9"])], {previous: first});
      await openWorkspace(fixture, first);
      await expect(artifactPage(page).locator("#status")).toHaveText("Read only");
      await expect(await openInNewTab(fixture)).toHaveURL(first.links.version);

      const archived = await fetch(`${fixture.server.baseUrl}/api/v1/projects/prj_default/archive`, {
        headers: apiHeaders(fixture.installation, "page-view-button-archive"),
        method: "POST",
      });
      expect(archived.ok).toBe(true);
      await openWorkspace(fixture, second);
      await expect(artifactPage(page).locator("#status")).toHaveText("Read only");
      await expect(await openInNewTab(fixture)).toHaveURL(second.links.version);
    });
  });

  test("a blocked new tab is reported", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const published = await publishFiles(fixture, [tracker([])], {mode: "interact"});
      await page.addInitScript(() => { window.open = () => null; });
      await openWorkspace(fixture, published);
      await expect(artifactPage(page).locator("#status")).toHaveText("Ready");
      await page.getByRole("button", {name: "Open in a new tab"}).click();
      await expect(page.getByRole("alert"))
        .toHaveText("Your browser blocked the new tab. Allow pop-ups for this server and try again.");
    });
  });

  test("a page without a background colour looks as it does raw, in the dark theme too", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      await page.addInitScript(() => { localStorage.setItem("artifact-review-theme", "moon"); });
      const published = await publishFiles(fixture, [tracker([])]);
      await page.goto(pageViewUrl(fixture, published));
      await expect(artifactPage(page).locator("#status")).toHaveText("Ready");
      await expect(page.locator("html")).toHaveAttribute("data-review-theme", "moon");
      await expect(page.frameLocator(".as-artifact-frame").locator("body"))
        .toHaveCSS("background-color", "rgb(255, 255, 255)");
    });
  });

  test("Review's browser tools are not offered in the page view", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      await installFakeModelContext(fixture.context);
      const published = await publishFiles(fixture, [tracker([])]);
      await page.goto(published.links.review);
      await expect.poll(() => registeredToolNames(page)).toEqual([...expectedToolNames]);
      await page.goto(pageViewUrl(fixture, published));
      await expect(artifactPage(page).locator("#status")).toHaveText("Ready");
      expect(await registeredToolNames(page)).toEqual([]);
    });
  });

  test("consent is shared with Review, and turning it off there reaches the page view", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const published = await publishFiles(fixture, [tracker([])], {mode: "interact"});
      const own = await fixture.context.newPage();
      await own.goto(pageViewUrl(fixture, published));
      const ownContent = artifactPage(own);
      await ownContent.getByLabel("Task 1", {exact: true}).check();
      await consentPrompt(own).getByRole("button", {name: "Allow saving"}).click();
      await expect(ownContent.locator("#status")).toHaveText("Saved");

      await page.goto(`${fixture.server.baseUrl}/review?project=prj_default&artifact=${published.artifact.id}`);
      const content = artifactPage(page);
      await content.getByLabel("Task 2", {exact: true}).check();
      await expect(content.locator("#status")).toHaveText("Saved");
      await expect(consentPrompt(page)).toHaveCount(0);

      await page.getByRole("tab", {name: "Details"}).click();
      await page.getByRole("button", {name: "Turn off page saving"}).click();
      await ownContent.getByLabel("Task 3", {exact: true}).check();
      await expect(consentPrompt(own)).toBeVisible();
      expect(await storedTicks(fixture, published)).toEqual(["Task 1", "Task 2"]);
    });
  });

  test("a viewer who cannot manage the artifact sees a read-only page", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const published = await publishFiles(fixture, [tracker(["Task 9"])]);
      const archived = await fetch(`${fixture.server.baseUrl}/api/v1/projects/prj_default/archive`, {
        headers: apiHeaders(fixture.installation, "page-view-archive"),
        method: "POST",
      });
      expect(archived.ok).toBe(true);
      await page.goto(pageViewUrl(fixture, published));
      const content = artifactPage(page);
      await expect(content.locator("#status")).toHaveText("Read only");
      await expect(content.getByLabel("Task 9", {exact: true})).toBeChecked();
      await content.getByLabel("Task 1", {exact: true}).check();
      await expect(content.locator("#status")).toHaveText("Not saved: not_allowed");
      await expect(consentPrompt(page)).toHaveCount(0);
      expect(await savedVersions(fixture, published)).toHaveLength(1);
    });
  });

  test("an expired team session keeps the page view and its changes", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const published = await publishFiles(fixture, [tracker([])]);
      await page.route("**/auth/context", (route) => route.fulfill({
        json: {accessMode: "private_team", login: {kind: "oidc"}},
      }));
      await page.goto(pageViewUrl(fixture, published));
      const content = artifactPage(page);
      await expect(content.locator("#status")).toHaveText("Ready");
      const cookies = await fixture.context.cookies();
      await fixture.context.clearCookies();
      await content.getByLabel("Task 1", {exact: true}).check();
      await expect(content.locator("#status")).toHaveText("Not saved");
      const notice = page.getByRole("alert").filter({hasText: "Your session expired"});
      await expect(notice.getByRole("link", {name: "Sign in"})).toBeVisible();
      await fixture.context.addCookies(cookies);
      await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await expect(notice).toHaveCount(0);
      await content.getByLabel("Task 2", {exact: true}).check();
      await consentPrompt(page).getByRole("button", {name: "Allow saving"}).click();
      await expect(content.locator("#status")).toHaveText("Saved");
      expect(await storedTicks(fixture, published)).toEqual(["Task 1", "Task 2"]);
    });
  });

  test("a merged save shows the page another author updated", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const first = await publishFiles(fixture, [tracker([])]);
      const address = pageViewUrl(fixture, first);
      await page.goto(address);
      const content = artifactPage(page);
      await expect(content.locator("#status")).toHaveText("Ready");
      await publishFiles(fixture, [tracker(["Task 9"], "<p>New section</p>")], {previous: first});
      await content.getByLabel("Task 1", {exact: true}).check();
      await consentPrompt(page).getByRole("button", {name: "Allow saving"}).click();
      await expect(content.getByText("New section")).toBeVisible();
      await expect(content.getByLabel("Task 1", {exact: true})).toBeChecked();
      await expectOnlyThePage(page);
      expect(page.url()).toBe(address);
    });
  });

  test("a deleted artifact leads back to Review", async ({browser}) => {
    await withFixture(browser, async (fixture) => {
      const {page} = fixture;
      const published = await publishFiles(fixture, [tracker([])]);
      const deleted = await fetch(
        `${fixture.server.baseUrl}/api/v1/artifacts/${published.artifact.id}?projectId=prj_default`,
        {
          body: JSON.stringify({expectedCurrentVersionId: published.version.id}),
          headers: apiHeaders(fixture.installation, "page-view-delete-artifact"),
          method: "DELETE",
        },
      );
      expect(deleted.ok).toBe(true);
      await page.goto(pageViewUrl(fixture, published));
      await expect(page.getByText("Review target unavailable")).toBeVisible();
      await expect(page.getByRole("link", {name: "Open Review"})).toHaveAttribute("href", "/review");
    });
  });
});
