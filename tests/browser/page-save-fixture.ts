import {readFileSync} from "node:fs";

import type {Browser, Page} from "@playwright/test";
import {z} from "zod";

import type {PublishResponse, TestSiteFile} from "../support/publishing.js";
import {
  localLogin,
  startBrowserFixture,
  stopBrowserFixture,
  type BrowserFixture,
} from "./browser-fixture.js";

/** The script of the documented example, so the page authors copy is the one tested. */
const trackerScript = /```html\n[\s\S]*?<script>\n([\s\S]*?)<\/script>\n[\s\S]*?```/u
  .exec(readFileSync("docs/review-mode.md", "utf8"))?.[1] ?? "";

/** A tracker that saves its ticks and remembers its filter, as an author would write it. */
export function tracker(done: readonly string[], extra = ""): TestSiteFile {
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

export function htmlPage(path: string, html: string): TestSiteFile {
  return {bytes: new TextEncoder().encode(html), mediaType: "text/html; charset=utf-8", path};
}

/** The open page, or the one an update is loading. */
export function artifactPage(page: Page) {
  return page.frameLocator(".as-artifact-frame:not([inert] *)").frameLocator("iframe");
}

export function consentPrompt(page: Page) {
  return page.getByRole("dialog", {name: "Let this page save changes to this artifact as you?"});
}

const versionListSchema = z.object({
  versions: z.array(z.object({version: z.object({id: z.string(), number: z.number()})})),
});

export async function savedVersions(fixture: BrowserFixture, published: PublishResponse) {
  const response = await fixture.context.request.get(
    `${fixture.server.baseUrl}/api/v1/artifacts/${published.artifact.id}/versions?projectId=prj_default`,
  );
  const {versions} = versionListSchema.parse(await response.json());
  return versions.map(({version}) => version).toSorted((left, right) => left.number - right.number);
}

/** The tasks ticked in the newest stored version. */
export async function storedTicks(fixture: BrowserFixture, published: PublishResponse): Promise<readonly string[]> {
  const latest = (await savedVersions(fixture, published)).at(-1);
  const response = await fixture.context.request.get(
    `${fixture.server.baseUrl}/api/v1/artifacts/${published.artifact.id}/versions/${latest?.id}/file?projectId=prj_default&path=index.html`,
  );
  const state = /id="artifact-state">(.*?)<\/script>/u.exec(await response.text())?.[1] ?? "";
  return z.object({done: z.array(z.string())}).parse(JSON.parse(state)).done.toSorted();
}

export async function withFixture(browser: Browser, run: (fixture: BrowserFixture) => Promise<void>): Promise<void> {
  const fixture = await startBrowserFixture(browser);
  try {
    await localLogin(fixture);
    await run(fixture);
  } finally {
    await stopBrowserFixture(fixture);
  }
}
