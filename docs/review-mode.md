# Review mode

HTML artifacts have two Review modes. **Annotate** captures clicks for comments. **Interact** lets clicks reach the artifact so people can use a prototype. The existing mode toggle and Escape shortcut remain available.

Every artifact has a default `reviewMode`: `annotate` or `interact`. Existing artifacts and new artifacts without an explicit choice default to `annotate`. The default belongs to the artifact and remains through publication and restore of immutable versions.

## Review a file

Open a Review link to work on the version and file the sender selected. In full screen, open **Comments** to see the discussion. On a phone, **More** also gives you access to files and downloads. Use **Exit full screen** to return to the workspace.

- In **Annotate**, select text or a page element. Check the excerpt, add another target if needed and select **Post comment**. A numbered marker opens its thread. Use **Add a comment** in **Comments** for a note about the version as a whole.
- Use **Cancel** on an unfinished reply to keep a local draft. Select **Resume reply** on that thread to continue. **Discard** removes the draft.
- In **Files**, choose the file you want to preview. You can download that file or download the version as a ZIP when it contains several files.
- In **History**, select **Versions** to compare two versions or **Activity** to see what happened. Opening an older version leaves the current release alone. **Make current** requires confirmation.
- Drag a panel divider to change its width. Shift-click it to restore the default. With the divider focused, use the left and right arrows to resize it or **Shift+Enter** to reset it. A plain click or **Enter** closes the panel.

Open **Keyboard shortcuts** in the catalog footer to see the available keys or turn off single-key shortcuts. When those shortcuts are enabled, **?** opens the same list.

## Share a review

Open **Share** and check the version and file under **Review version**. For an interactive example, choose **Interact** under **Open in**. Select **Copy Review link** to include that choice in the link. It has no effect on the saved default.

| Destination | What the recipient opens |
| --- | --- |
| Review version | The selected version, file and discussion, subject to the recipient's access. |
| Latest release | The current release without Review. This address follows later releases and works while the release is public. |
| Raw version | The selected version's entry file without Review. For a private version, first open the raw artifact from Review to authorize the browser. |

**Manage access** changes who can open the artifact. Even while viewing an older version, the public link serves the current release. Check its version before saving. If the version or the audience changed, review the refreshed details and choose again.

## Choose a default when publishing

With the CLI:

```sh
artifactserver publish ./dist --name "Product prototype" --review-mode interact
```

`--review-mode` applies only to a new artifact. It cannot be combined with `--artifact` when publishing a new version.

With MCP, include `reviewMode` in the `new_artifact` target of `artifact_commit_upload`:

```json
{
  "kind": "new_artifact",
  "name": "Product prototype",
  "reviewMode": "interact"
}
```

The HTTP upload-commit request accepts the same field in `target`. A `new_version` target does not accept it.

## Change an existing default

Read the artifact to obtain its current version ID. Call `artifact_set_review_mode` with `artifactId`, `reviewMode`, `expectedCurrentVersionId`, a new `idempotencyKey`, and, when needed, `projectId`.

The HTTP equivalent is:

```http
PATCH /api/v1/artifacts/art_example/review-mode?projectId=prj_example
Idempotency-Key: example-review-mode-change
Content-Type: application/json

{"reviewMode":"interact","expectedCurrentVersionId":"ver_example"}
```

The project query is optional. The operation requires artifact-management permission and checks that the current version still matches `expectedCurrentVersionId`. Reuse the idempotency key only for an exact retry. Changing the default records a `change_review_mode` action; it creates no version and changes no stored file bytes or version IDs.

## Override a mode in a link

Add `mode=interact` or `mode=annotate` to a Review URL. For example, add `&mode=interact` to the returned `links.review` URL, which already has query parameters.

The initial mode is chosen in this order: a valid link override, the artifact's stored default, then `annotate`. An invalid mode value is ignored. Review navigation preserves a valid override, and browser back and forward restore it. Changing the mode with the toggle or Escape does not change the stored default. Refreshing Review data or changing the selected version does not reset a manual choice.

Mode selection changes HTML Review interaction only. It does not change artifact access, sandboxing, raw-content links, or the presentation of image and video previews.

## Let a page save its own data

A single-file HTML artifact can save what people change in it, such as the ticked boxes of a tracker. Each save publishes a new version, and the page stays in place. It works in Review, for a signed-in person who can manage the artifact, when the page was opened at the current version. It also works in the page view below. The raw artifact link cannot save.

Keep the data as JSON in one state block, with exactly this opening tag and only once in the file:

```text
<script type="application/json" id="artifact-state">
```

A save replaces the JSON in that block. Everything else in the file stays the same. The file must be valid UTF-8 without a byte order mark.

On the first save, Review asks: "Let this page save changes to this artifact as you?" The answer is kept for that person and artifact in that browser. To withdraw it, open **Details** and select **Turn off** beside **Page saving**. After **Not now**, the page is asked again when you next open it.

Comments stay with the version they were written on. If a save lands while you are writing one, Review moves to the new version after you post or cancel it. If someone else changed the page itself while you had it open, the updated page is shown after your changes are saved.

### Open the page on its own

In Review, select **Open in a new tab** at the bottom of the preview. When the page has contacted Review to load or save its data and you can save it, it opens in its page view: only the page, with no Review controls or comments, and saving still works. Every other page opens as the raw artifact.

The page view's address is `/review?project=prj_example&artifact=art_example&view=page`. It names no version, so it always opens the current one and is safe to bookmark. People need the same access as in Review. Someone who cannot save sees the page, and its `load` request is answered with `canSave: false`.

Allowing or turning off page saving applies to Review and the page view together. The page runs in the same sandbox as in Review, so its own browser storage, pop-ups and form submissions stay blocked.

### Updates while the page is open

An artifact opened at its current version shows a new version by itself, in Review and in the page view, usually within 7 seconds of its publication. A hidden tab updates when you return to it. A past version you opened stays open.

The update waits while a save is in progress, a comment is being written or a dialog is open. Review shows **A new version is available** with a **Show it** button instead when the version on screen has open comments, or when a change on the page could not be saved and the page did not hand it over.

An update loads the page again. Before it does, Review posts `{type: "artifact-page-update", v: 1}` to a page that has sent it a request. The page has 500 milliseconds to answer with `handover` and whatever it wants to keep, such as unsaved changes and its scroll position. The new page receives that text once, as `handoverJson` in the answer to `load`. It stays in the browser tab and publishes nothing by itself. A page without this code still updates, but it loses its scroll position, text typed into it and any change it has not sent yet. Markdown files and other documents start at the top again, and a video starts over.

### Messages

The page posts a request to `parent` with `{type: "artifact-page", v: 1, id, op}` and the field below. `id` is any string of 1 to 64 characters that the page has not used yet. Requests with any other field are ignored.

| `op` | Field | Purpose |
| --- | --- | --- |
| `load` | None | Ask whether saving is possible and get this viewer's remembered data. |
| `save` | `stateJson`, up to 256 KiB of JSON | Publish the state as a new version. |
| `remember` | `valueJson`, up to 4 KiB of JSON | Keep a viewer's choice, such as a filter, in this browser. It creates no version. |
| `handover` | `valueJson`, up to 256 KiB of JSON | Answer `artifact-page-update` with what the page that replaces this one should get. |

Send one save at a time and wait for its answer. A save sent before the page has seen a `conflict` is answered with `conflict` too.

Review answers with `{type: "artifact-page-reply", v: 1, id, result}`. A page opened as a raw artifact gets no answer.

| `result.status` | Other fields | Meaning |
| --- | --- | --- |
| `ready` | `canSave`, `rememberedJson` or `null`, `handoverJson` or `null` | The answer to `load`. |
| `remembered` | None | The choice or handover is received. |
| `saved` | `versionNumber` | The new version is current. |
| `conflict` | `stateJson` | Someone else published first. Nothing was saved. Apply the unsaved changes to this newer state and save again. |
| `refused` | `reason` | `declined`, `not_allowed`, `past_version`, or `unsupported` when the artifact has several files or no valid state block. |
| `failed` | `message` | The save did not complete. Keep the changes and try again. |

### Example

This page saves half a second after the last tick, merges its unsaved ticks after a conflict, remembers its filter, and keeps unsaved ticks and its scroll position across an update.

```html
<!doctype html>
<html lang="en">
<title>Launch tracker</title>
<label>Show
  <select id="filter"><option value="all">All</option><option value="open">Open</option></select>
</label>
<p id="status" role="status"></p>
<ul id="tasks">
  <li><label><input type="checkbox" value="copy"> Write the copy</label></li>
  <li><label><input type="checkbox" value="images"> Pick the images</label></li>
</ul>
<script type="application/json" id="artifact-state">{"done":[]}</script>
<script>
  const states = {conflict: "Merging", failed: "Not saved", refused: "Not saved", saved: "Saved"};
  const waiting = new Map();
  let nextId = 0;
  const ask = (request) => new Promise((resolve) => {
    const id = String(nextId++);
    waiting.set(id, resolve);
    parent.postMessage({type: "artifact-page", v: 1, id, ...request}, "*");
  });
  addEventListener("message", ({data, source}) => {
    if (source !== parent || data?.v !== 1) return;
    if (data.type === "artifact-page-update") {
      const kept = {scroll: document.documentElement.scrollTop, unsaved: [...unsaved]};
      void ask({op: "handover", valueJson: JSON.stringify(kept)});
    }
    if (data.type !== "artifact-page-reply") return;
    waiting.get(data.id)?.(data.result);
    waiting.delete(data.id);
  });

  const list = document.querySelector("#tasks");
  const filter = document.querySelector("#filter");
  const status = document.querySelector("#status");
  let done = new Set(JSON.parse(document.querySelector("#artifact-state").textContent).done);
  const unsaved = new Map();
  let timer;
  let saving = false;

  const render = () => {
    for (const box of list.querySelectorAll("input")) {
      box.checked = done.has(box.value);
      box.closest("li").hidden = filter.value === "open" && box.checked;
    }
  };
  const apply = (changes) => {
    for (const [task, ticked] of changes) {
      if (ticked) done.add(task);
      else done.delete(task);
    }
  };
  const save = async (attempt = 1) => {
    if (saving || unsaved.size === 0) return;
    saving = true;
    status.textContent = "Saving";
    const sent = new Map(unsaved);
    const result = await ask({op: "save", stateJson: JSON.stringify({done: [...done]})});
    saving = false;
    status.textContent = states[result.status] + (result.reason ? ": " + result.reason : "");
    if (result.status === "saved") {
      for (const [task, ticked] of sent) if (unsaved.get(task) === ticked) unsaved.delete(task);
      if (unsaved.size > 0) schedule();
    } else if (result.status === "conflict") {
      done = new Set(JSON.parse(result.stateJson).done);
      apply(unsaved);
      render();
      if (attempt < 3) await save(attempt + 1);
      else status.textContent = "Not saved";
    }
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(save, 500);
  };

  list.addEventListener("change", ({target}) => {
    unsaved.set(target.value, target.checked);
    apply([[target.value, target.checked]]);
    render();
    schedule();
  });
  filter.addEventListener("change", () => {
    render();
    void ask({op: "remember", valueJson: JSON.stringify({filter: filter.value})});
  });
  render();
  void ask({op: "load"}).then(({canSave, handoverJson, rememberedJson}) => {
    filter.value = JSON.parse(rememberedJson ?? "{}").filter ?? "all";
    status.textContent = canSave ? "Ready" : "Read only";
    const kept = JSON.parse(handoverJson ?? "null");
    for (const [task, ticked] of kept?.unsaved ?? []) unsaved.set(task, ticked);
    apply(unsaved);
    render();
    if (kept) document.documentElement.scrollTop = kept.scroll;
    if (unsaved.size > 0) schedule();
  });
</script>
</html>
```
