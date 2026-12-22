import {sha256Hex} from "../lib/sha256.ts";

/** The one tag a page keeps its data in. Any other spelling is not a state block. */
const stateOpenTag = '<script type="application/json" id="artifact-state">';
const scriptCloseTag = /<\/script[\t\n\f\r />]/iu;

/** Where the block's text starts and ends, or null unless it can be replaced safely. */
function stateRange(html: string): {readonly end: number; readonly start: number} | null {
  const tag = html.indexOf(stateOpenTag);
  if (tag === -1 || html.includes(stateOpenTag, tag + 1)) return null;
  const start = tag + stateOpenTag.length;
  const length = html.slice(start).search(scriptCloseTag);
  if (length === -1) return null;
  const end = start + length;
  return normalizedJson(html.slice(start, end)) === null ? null : {end, start};
}

function normalizedJson(text: string): string | null {
  try {
    return JSON.stringify(JSON.parse(text));
  } catch {
    return null;
  }
}

/** The page's saved JSON, or null unless it has exactly one valid state block. */
export function readPageState(html: string): string | null {
  const range = stateRange(html);
  return range === null ? null : html.slice(range.start, range.end);
}

/**
 * The page with new JSON in its state block and every other character kept.
 * Escaping `<` means no value can end the script element or start a comment.
 */
export function replacePageState(html: string, stateJson: string): string | null {
  const range = stateRange(html);
  const json = normalizedJson(stateJson);
  if (range === null || json === null) return null;
  return html.slice(0, range.start)
    + json.replaceAll("<", "\\u003c")
    + html.slice(range.end);
}

/**
 * Whether decoded text still encodes to the stored bytes. A byte order mark or
 * invalid UTF-8 is lost in decoding, so saving that text would alter the page.
 */
export async function matchesDigest(html: string, sha256: string): Promise<boolean> {
  return await sha256Hex(new TextEncoder().encode(html)) === sha256;
}
