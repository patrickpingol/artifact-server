/** PRV-007: a save changes the JSON in a page's state block and nothing else. */

import {createHash} from "node:crypto";

import {describe, expect, test} from "vitest";

import {matchesDigest, readPageState, replacePageState} from "../../apps/web/src/review/page-state.js";

const openTag = '<script type="application/json" id="artifact-state">';
const before = "<!doctype html>\r\n<title>Tracker – ✓</title>\n";
const after = "</script >\n<script>const cost = '$&';</script>\t\n";
const page = `${before}${openTag}\n  {"done": [1]}\n${after}`;

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** What `Response.text()` hands the shell for these bytes. */
function decoded(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

describe("page state block", () => {
  test("reads the block's JSON", () => {
    expect(JSON.parse(readPageState(page) ?? "")).toEqual({done: [1]});
  });

  test("replaces the block and leaves everything outside it identical", () => {
    expect(replacePageState(page, '{ "done": [1, 2] }'))
      .toBe(`${before}${openTag}{"done":[1,2]}${after}`);
  });

  test("a value cannot close the script element or open another", () => {
    const value = {note: "</script><script>alert(1)</script><!--"};
    const saved = replacePageState(page, JSON.stringify(value)) ?? "";
    expect(saved.split(openTag)).toHaveLength(2);
    expect(saved).not.toContain("alert(1)</script>");
    expect(saved.endsWith(after)).toBe(true);
    expect(JSON.parse(readPageState(saved) ?? "")).toEqual(value);
  });

  test("a value holding replacement patterns or the opening tag survives", () => {
    const value = {note: `$& $1 $\` ${openTag}`};
    const saved = replacePageState(page, JSON.stringify(value)) ?? "";
    expect(JSON.parse(readPageState(saved) ?? "")).toEqual(value);
  });

  test("refuses a page without exactly one valid block", () => {
    const pages = {
      invalid: `${openTag}{done: [1]}</script>`,
      missing: "<!doctype html><title>Plain</title>",
      otherId: '<script type="application/json" id="other">{}</script>',
      twice: `${openTag}{}</script>${openTag}{}</script>`,
      unclosed: `${openTag}{}`,
    };
    for (const html of Object.values(pages)) {
      expect(readPageState(html)).toBeNull();
      expect(replacePageState(html, "{}")).toBeNull();
    }
  });

  test("refuses state that is not JSON", () => {
    expect(replacePageState(page, "{done: [1]}")).toBeNull();
  });
});

describe("source digest", () => {
  test("matches a page that decodes and encodes to its own bytes", async () => {
    const bytes = new TextEncoder().encode(page);
    expect(await matchesDigest(decoded(bytes), sha256(bytes))).toBe(true);
  });

  test("does not match a page with a byte order mark or an invalid UTF-8 byte", async () => {
    const bytes = new TextEncoder().encode(page);
    const marked = Uint8Array.from([0xEF, 0xBB, 0xBF, ...bytes]);
    const invalid = Uint8Array.from([...bytes, 0xFF]);
    expect(await matchesDigest(decoded(marked), sha256(marked))).toBe(false);
    expect(await matchesDigest(decoded(invalid), sha256(invalid))).toBe(false);
  });
});
