# Artifact live update

**Status:** Approved 2026-12-22. Built and deployed 2026-12-23. Recorded as PRV-009 and [decision 0040](./decisions/0040-artifact-live-update.md). Extends [artifact page view](./artifact-page-view-spec.md) and [artifact page save](./artifact-page-save-spec.md).

## Why

Review reads an artifact once, when it is opened. When an agent publishes a new version, an open page stays on the old one, and because the address names that version, reloading does not help either.

## Goals

- An open page shows a new version by itself, within about seven seconds.
- Nobody loses a tick, a comment or their place because someone else published.
- It works the same on every deployment, including Cloudflare.

## Non-goals

- Instant push, or showing who else has the page open.
- Updating the raw artifact link.
- Merging changes inside Review. Only the page knows how its changes combine.

## Approaches

1. **Ask on a timer (chosen).** Review asks for the current version every 7 seconds while the tab is visible, and at once when it becomes visible again. Comments already work this way. It needs no server change.
2. **Server-sent events.** Updates arrive in about a second. The Cloudflare deployment has no component that can tell every open connection about a publish, so it would need a Durable Object. The other deployments would need their own way to pass the message between servers, and proxies must allow long connections.
3. **WebSocket.** The same server work as server-sent events, for a two-way channel this does not need.

The update below does not depend on how Review hears about a version, so push can replace the timer later.

## Behavior

1. Review follows new versions while it shows the current version. A past version that someone opened stays open. An address that named the current version when it was opened follows too.
2. **Page view:** the new version replaces the page by itself.
3. **Review:** the same, unless the open version has open comments. Comments belong to their version and would disappear from view, so Review then shows "A new version is available" with a **Show it** button.
4. An update waits for a save in progress, for a comment being written and for an open dialog. If several versions arrive, only the newest is shown.
5. A page's own save does not reload it. If the save was merged with someone else's change to the page itself, the updated page now loads by itself, where Review used to offer it.
6. If the selected file is not in the new version, its entry file is shown.
7. A failed check changes nothing on screen. The next one tries again.
8. An HTML page that an update replaces stays on screen, unable to act, until the new page is drawn or has taken 3 seconds. Other files show their loading state, as they do when opened.

## Handover

Before it replaces a page, Review sends it `{type: "artifact-page-update", v: 1}`. A page that has something to keep answers within 500 ms with a new request, `op: "handover"`, and `valueJson` of up to 256 KiB. The new page gets it as `handoverJson` in the answer to its `load` request, once. A page typically hands over unsaved changes and its scroll position, applies them to the new state, and saves.

- The value is held in the tab's memory for one update and given only to the same artifact. It is never stored or sent to the server.
- A page that does not answer is replaced anyway, except when its last save was declined or failed. Review then offers the new version with the same notice and button.
- After "Not now", the page an update loads is not asked again. Opening the page again may ask.
- Existing pages keep working without a change.

## Safety

The sandbox, content policy, API and consent rules do not change. A handover comes only from the document Review rendered and publishes nothing by itself.

## Builder's choices

Message and field names, the notice's look, requirement IDs, and how the timer is shared with comments.

## Tests

- Page view and Review show a version published elsewhere without a reload. The address in Review names it.
- A past version stays. Open comments, a comment being written and a failed save hold the update as described.
- An unsaved tick and the scroll position survive an update through the handover, and the tick is then saved.
- The old page stays on screen while the new one loads, saves nothing more, and gives way to a new version that fails or never finishes loading.
- A page without handover code still updates. A nested frame cannot hand anything over, and an oversized value is ignored.
- A hidden tab asks nothing, and asks at once when it returns.

## Rollout

Deploy the web application together with the page view. Then publish the Execution Map once with the handover code.
