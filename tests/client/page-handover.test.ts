import {afterEach, beforeEach, describe, expect, test, vi} from "vitest";

import {createPageHandover, handoverTarget} from "../../apps/web/src/review/page-handover.js";

describe("page handover", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  test("the new version gets what the old page kept, once", async () => {
    const handover = createPageHandover();
    let asked = 0;
    const answered = handover.ask("ver_2", () => { asked += 1; });
    expect(asked).toBe(1);
    handover.receive('{"unsaved":[1]}');
    expect(await answered).toBe(true);
    expect(handover.take("ver_2")).toBe('{"unsaved":[1]}');
    expect(handover.take("ver_2")).toBeNull();
  });

  test("a target names one person, artifact, version and file", () => {
    const target = {artifactId: "art_1", path: null, principalId: "usr_1", versionId: "ver_2"};
    const others = [
      {...target, principalId: "usr_2"}, {...target, artifactId: "art_2"},
      {...target, versionId: "ver_3"}, {...target, path: "notes.html"},
    ];
    const names = [target, ...others].map(handoverTarget);
    expect(new Set(names).size).toBe(names.length);
    expect(handoverTarget({...target})).toBe(names[0]);
  });

  test("only the target it was meant for gets it", async () => {
    const handover = createPageHandover();
    const answered = handover.ask("ver_2", () => undefined);
    handover.receive("1");
    await answered;
    expect(handover.take("ver_1")).toBeNull();
  });

  test("a silent page is given 500 ms, and a late answer is dropped", async () => {
    const handover = createPageHandover();
    let settled = false;
    const answered = handover.ask("ver_2", () => undefined).then((result) => {
      settled = true;
      return result;
    });
    await vi.advanceTimersByTimeAsync(499);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await answered).toBe(false);
    handover.receive("1");
    expect(handover.take("ver_2")).toBeNull();
  });

  test("a second answer, or one nobody asked for, changes nothing", async () => {
    const handover = createPageHandover();
    handover.receive('"unasked"');
    const answered = handover.ask("ver_2", () => undefined);
    handover.receive('"first"');
    handover.receive('"second"');
    await answered;
    expect(handover.take("ver_2")).toBe('"first"');
  });

  test("asking again forgets an answer that was never used", async () => {
    const handover = createPageHandover();
    const first = handover.ask("ver_2", () => undefined);
    handover.receive('"old"');
    await first;
    const second = handover.ask("ver_2", () => undefined);
    await vi.advanceTimersByTimeAsync(500);
    expect(await second).toBe(false);
    expect(handover.take("ver_2")).toBeNull();
  });
});
