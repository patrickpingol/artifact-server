# Artifact page save

**Status:** Approved 2026-12-22. Built and deployed the same day. Recorded as PRV-007 and [decision 0038](./decisions/0038-artifact-page-save.md).

## Why

Some artifacts are working pages, such as a tracker whose boxes are ticked by hand. Review runs a page in an opaque sandbox with no browser storage and no API access, so ticks and filters are lost on reload.

## Goals

- A change made in the page is saved as a new version without leaving Review.
- A filter or view choice is remembered per person, without creating a version.
- A save never overwrites a change an agent published in between.

## Non-goals

- Saving from the raw link, or by someone who is not signed in.
- Artifacts with more than one file. The first version supports one HTML file.
- Live updates between two open browsers.
- A page changing its own code, name, access or tags.

## Approaches

1. **Patch the web application (chosen).** Review relays the save and publishes it with the viewer's session through the existing upload API. It works in every browser, but a fork must be maintained.
2. **Userscript.** No server change, but it must be installed in every browser.
3. **Keep the page on claude.ai.** No work, but it is off this server.

## Behavior

1. The page keeps its data in `<script type="application/json" id="artifact-state">`.
2. It posts `load`, `save` (the new state) or `remember` (viewer choices) to its parent. The review frame accepts these only from its own nested frame, validates them and relays them to the shell.
3. On the first save, Review asks: "Let this page save changes to this artifact as you?" The answer is kept per person and artifact in that browser and can be turned off. This needs no database change.
4. The shell reads the current version, replaces only the contents of the state block, uploads the file and commits it with `expectedCurrentVersionId`.
5. If the current version is not the one the page last loaded or saved, the shell publishes nothing and returns the newest state. The page reapplies its unsaved changes and saves again.
6. After a save the page stays in place and the address moves to the new version, so a reload shows it.
7. `remember` data is kept in the shell's browser storage per person and artifact, and is returned on `load`.

## Safety

- The page never receives a session, CSRF token, grant or API address.
- The shell chooses the artifact. The page cannot name another one.
- Only the JSON in the state block changes. It is escaped so it cannot close the script element.
- Saving needs a signed-in viewer who can manage the artifact, and the page must have been opened at the current version.
- Annotate mode already keeps clicks from the page. A change made just before switching to Annotate is still saved.
- Limits: 256 KiB of state, 4 KiB of remembered choices, one save at a time.
- The frame sandbox, content policy and API do not change.

## Builder's choices

Message names, the prompt's exact look, the setting's location and requirement IDs.

## Tests

- Browser: tick, reload and see it kept; filter kept; prompt refused; conflict merged; old version and signed-out viewer cannot save.
- Hostile: forged source, oversized or malformed state, `</script>` in a value, a page naming another artifact.
- `pnpm verify:iteration` before handoff.

## Rollout

Build an image from the fork and deploy it. Then publish the Heikou Execution Map with its state block and save code switched to this contract.
