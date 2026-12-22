# 0040: An open page follows the current version

**Status:** Accepted
**Date:** December 23, 2026

Recorded as PRV-009. The contract is in the
[artifact live update spec](../artifact-live-update-spec.md).

## Decision

While an artifact is open at its current version, Review asks for the current
version every 7 seconds, on the timer comments already use, and shows a new
one by itself. Only the web application changes.

## Why

Review read an artifact once. A page kept open while an agent worked went out
of date, and reloading it opened the same old version again.

## Alternatives

Server-sent events or a WebSocket would bring an update in about a second. The
Cloudflare deployment has nothing that can reach every open connection, so it
would need a Durable Object, and the other deployments would need their own way
to pass a publication between servers. Decisions 0019 and 0021 chose polling
for the same reason. What a page does about a new version does not depend on
how Review hears of it, so push can replace the timer.

## Recorded decisions

### Comments come before freshness

A comment belongs to its version. While the version on screen has open
comments, Review offers the update instead of taking them off the screen.

### The page keeps its own changes

Only the page knows what it has not saved. Review asks it before replacing it,
holds the answer in the tab, and gives it once to the page that shows the new
version. A page that does not answer is replaced, unless its last change could
not be saved.

### Other documents start over

Markdown, images, video and pages without handover code have no way to keep
their place, so an update shows them from the start. Freshness was preferred;
keeping the reader's place in them is open for later.

### An open dialog holds the update

A dialog such as Delete or Make current confirms something about the version
on screen, so that version does not change underneath it.

### An update is not a new visit

A viewer who chose "Not now" is not asked again by a page that an update loaded.

### An answer from before a save is dropped

A check can overlap the page's own save. Its answer counts only if no save
started or ended in the meantime, so a page never goes back to an older version.
