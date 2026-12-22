/** PRV-007: the only messages a reviewed page can send to the Review shell. */

import {describe, expect, test} from "vitest";

import {pageRequestSchema} from "../../apps/web/src/review-frame/page-protocol.js";

const load = {id: "load-1", op: "load", type: "artifact-page", v: 1};
const save = {...load, op: "save", stateJson: '{"done":[1]}'};
const remember = {...load, op: "remember", valueJson: '{"filter":"open"}'};
const handover = {...load, op: "handover", valueJson: '{"unsaved":[1]}'};

function accepted(message: string | Readonly<Record<string, number | string>>): boolean {
  return pageRequestSchema.safeParse(message).success;
}

/** A JSON string of exactly `bytes` UTF-8 bytes. */
function jsonOfBytes(bytes: number): string {
  return JSON.stringify("a".repeat(bytes - 2));
}

describe("page request contract", () => {
  test("accepts load, save, remember and handover unchanged", () => {
    for (const message of [load, save, remember, handover]) {
      expect(pageRequestSchema.parse(message)).toEqual(message);
    }
  });

  test("rejects a page that names an artifact or adds any other key", () => {
    for (const message of [load, save, remember, handover]) {
      expect(accepted({...message, artifactId: "art_other"})).toBe(false);
    }
    expect(accepted({...load, stateJson: "{}"})).toBe(false);
  });

  test("rejects another protocol version, type or operation", () => {
    expect(accepted({...load, v: 2})).toBe(false);
    expect(accepted({...load, type: "as-review-page-request"})).toBe(false);
    expect(accepted({...load, op: "publish"})).toBe(false);
    expect(accepted("load")).toBe(false);
  });

  test("limits the request id to 1 to 64 characters", () => {
    expect(accepted({...load, id: "a".repeat(64)})).toBe(true);
    expect(accepted({...load, id: "a".repeat(65)})).toBe(false);
    expect(accepted({...load, id: ""})).toBe(false);
  });

  test("rejects text that is not JSON", () => {
    expect(accepted({...save, stateJson: "{done:[1]}"})).toBe(false);
    expect(accepted({...save, stateJson: ""})).toBe(false);
    expect(accepted({...remember, valueJson: "undefined"})).toBe(false);
  });

  test("limits state to 256 KiB of UTF-8, not of characters", () => {
    expect(accepted({...save, stateJson: jsonOfBytes(262_144)})).toBe(true);
    expect(accepted({...save, stateJson: jsonOfBytes(262_145)})).toBe(false);
    const multiByte = JSON.stringify("é".repeat(131_072));
    expect(multiByte.length).toBeLessThan(262_144);
    expect(accepted({...save, stateJson: multiByte})).toBe(false);
  });

  test("limits a handover to 256 KiB of JSON", () => {
    expect(accepted({...handover, valueJson: jsonOfBytes(262_144)})).toBe(true);
    expect(accepted({...handover, valueJson: jsonOfBytes(262_145)})).toBe(false);
    expect(accepted({...handover, valueJson: "{unsaved"})).toBe(false);
  });

  test("limits remembered data to 4 KiB", () => {
    expect(accepted({...remember, valueJson: jsonOfBytes(4_096)})).toBe(true);
    expect(accepted({...remember, valueJson: jsonOfBytes(4_097)})).toBe(false);
  });
});
