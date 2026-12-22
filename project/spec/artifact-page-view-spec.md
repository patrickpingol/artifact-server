# Artifact page view

**Status:** Approved 2026-12-22. Built and deployed 2026-12-23. Recorded as PRV-008 and [decision 0039](./decisions/0039-artifact-page-view.md). Extends [artifact page save](./artifact-page-save-spec.md).

## Why

A page that saves its own data, such as a tracker, is easiest to use on its own in a tab. The button that opens a page without Review controls leads to the raw artifact, where saving cannot work.

## Goals

- The existing button opens a page that saves itself in a new tab where saving still works.
- The tab shows only the page, and its address can be bookmarked.

## Non-goals

- Saving from the raw link.
- Comments, history or Review shortcuts in the page view.
- New permissions for the page, or any change to the server, API or raw links.

## Approaches

1. **A page view in the web application (chosen).** Review renders only the page and saves through the existing code. The page keeps the restrictions it has in Review.
2. **The raw page saves through the Review tab that opened it.** Saving stops when that tab closes, and every page needs different code.
3. **The raw page gets its own permission to save.** Any published page could then act as its viewer.

## Behavior

1. The address is `/review?project=…&artifact=…&view=page`. It never names a version, so it always opens the current one, also after a save.
2. The new-tab button, **Open in a new tab**, opens this address when the page has asked Review to load or save, the viewer can manage the artifact, the current version is selected and the entry file is shown. In every other case it opens the raw artifact as before.
3. The page fills the window and receives every click. There are no Review controls, comment markers or Review shortcuts. The tab is named after the artifact, and a page without a background colour is shown on white, as on the raw link. Review's browser tools for agents are not offered.
4. Consent is shared with Review. A viewer who already allowed saving there is not asked again. Saving is turned off in Details in Review.
5. The consent question, the expired-session notice and the offer of a new version appear over or above the page, as in Review.
6. Someone who opens the address and cannot manage the artifact sees the page, and it is told that it cannot save. Someone signed out is asked to sign in and then returns to the page.
7. A page open both here and in Review follows the existing conflict rules, so neither tab overwrites the other.

## Limits

The page stays in the scripts-only sandbox. Its own browser storage, pop-ups and form submissions remain blocked, unlike on the raw link.

## Builder's choices

The name `view=page`, the button's label and tooltip for each destination, how the layout hides Review's controls, and requirement IDs.

## Tests

- The button opens the page view for a page that saves. A tick there is saved, and reloading the same address shows it.
- The address still opens the newest version after someone else publishes.
- No Review controls or comment markers are shown, and Review shortcuts do nothing.
- Consent given in Review is not asked for again. Without it, the question appears in the page view.
- The button still opens the raw artifact for a page that does not save, a past version, and a viewer who cannot manage the artifact.
- The expired-session notice and the updated-page offer work in the page view.

## Rollout

Deploy the web application. The Execution Map needs no change.
