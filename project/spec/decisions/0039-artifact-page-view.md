# 0039: A page that saves itself opens in its own view

**Status:** Accepted
**Date:** December 22, 2026

Recorded as PRV-008. The contract is in the
[artifact page view spec](../artifact-page-view-spec.md).

## Decision

`/review?project=…&artifact=…&view=page` shows an artifact's current version
on its own, without Review's controls, comments or shortcuts. The page saves
through Review as [decision 0038](./0038-artifact-page-save.md) describes. The
new-tab button opens this view for a page that can save and the raw artifact
for every other page.

## Why

A tracker is easiest to use alone in a tab. The new-tab button led to the raw
artifact on the content domain, where the page has no signed-in viewer and
cannot save.

Saving through the Review tab that opened the page would stop when that tab
closes and would need different code in every page. Giving the raw page its own
permission would let any published page act as its viewer.

## Recorded decisions

### The address names no version

The view is for using a page, not for reviewing a version. A bookmark opens
the current version, and a version, mode or path in the address is ignored.

### Only pages that save change destination

The page view keeps the scripts-only sandbox, which blocks things the raw
artifact allows, such as the page's own storage. A page that does not ask to
load or save therefore still opens raw. So does a page that has not asked yet.

### Turning saving off reaches every open tab

The stored answer is read at each save. An answer is kept in a tab's memory
only when the browser refuses to store it.
