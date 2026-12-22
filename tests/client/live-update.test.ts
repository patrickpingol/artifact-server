import {describe, expect, test} from "vitest";

import {liveUpdate, type LiveUpdate} from "../../apps/web/src/review/live-update.js";

const ready = {busy: false, following: true, openComments: 0, unsaved: false, updated: true};

describe("what an open page does about a new version", () => {
  test.each<[string, Partial<typeof ready>, LiveUpdate]>([
    ["it is already shown", {busy: true, openComments: 1, unsaved: true, updated: false}, "none"],
    ["a past version was opened on purpose", {busy: true, following: false}, "none"],
    ["a save or a comment is in progress", {busy: true, openComments: 1, unsaved: true}, "wait"],
    ["the open version has open comments", {openComments: 1}, "offer"],
    ["a change could not be saved", {unsaved: true}, "offer"],
    ["nothing would be lost", {}, "show"],
  ])("%s", (_, change, expected) => {
    expect(liveUpdate({...ready, ...change})).toBe(expected);
  });
});
