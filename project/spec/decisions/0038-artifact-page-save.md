# 0038: A page saves itself through Review

**Status:** Accepted
**Date:** December 22, 2026

Recorded as PRV-007. The contract is in the
[artifact page save spec](../artifact-page-save-spec.md).

## Decision

A single-file HTML artifact can ask Review to save its own data. The page
posts the new JSON to the review frame, which checks the sender and relays it
to the shell. With the viewer's consent, the shell replaces the JSON in the
page's state block and publishes the file as a new version through the
existing upload API and browser session. Only the web application changes.

## Why

Some artifacts are working pages, such as a tracker with boxes to tick. Review
runs a page in an opaque sandbox with no storage and no API access, so a
change was lost on reload.

A userscript would need no change here but must be installed in every browser.
Giving the page an API token or a wider sandbox would let any published page
act as its viewer.

## Recorded decisions

### The page names nothing

A request carries only the page's own data. The shell decides which artifact
is saved, and the page never receives a session, CSRF token, grant or API
address. The frame relays only messages from the document it rendered, so a
frame nested in that page cannot save.

### Only the state block changes

The shell edits the current version's stored text, not the running document.
It refuses a file whose text does not encode back to its stored digest, and it
escapes `<` in the JSON so a value cannot end the script element.

### Consent belongs to one person, artifact and browser

The answer is kept in the shell's browser storage, so it needs no database
change. It can be turned off in Details.

### A newer version is returned, not overwritten

A save expects the version the page last loaded, saved or was given. When
another version is current, nothing is published and the page gets the newest
state to merge. Only the page knows how its changes combine.

### The page stays loaded

After a save, Review moves to the new version without loading the page again,
so scroll position and unsaved input survive.

### An expired session does not close the page

The sign-in gate replaces Review and would discard unsaved changes. While a
page that can save is open, an expired session leaves it on screen. A local
owner's session is renewed in place. A team member gets a notice with a
sign-in link that opens in a new tab. If a different person signs in, Review
starts again.

### A save belongs to the person who allowed it

Someone else can sign in from another tab without the page noticing. Before
each save the shell checks who is signed in. If that changed, it publishes
nothing and Review starts again. One CSRF token, which the server ties to a
single session, covers the whole save, so a sign-in after the check makes the
server refuse the rest.

### The page can be older than the version it saved

After a merged save, the stored page has the other author's changes but the
page on screen does not. Review then shows the stored page, under the rules of
[decision 0040](./0040-artifact-live-update.md), which keep a change made in
the meantime.

### A comment being written holds the version

A comment belongs to the version it was started on, so Review moves to the
saved version only after the comment is posted or closed.
