import {describe, expect, test} from "vitest";

import {pageViewHref, readReviewLocation, reviewHref} from "../../apps/web/src/review/review-routes.js";

describe("page view address", () => {
  test("names no version, mode or path", () => {
    const address = "/review?project=prj_1&artifact=art_1&view=page";
    expect(pageViewHref("prj_1", "art_1")).toBe(address);
    expect(reviewHref({
      artifactId: "art_1", mode: "annotate", path: "a.html", projectId: "prj_1", versionId: "ver_1", view: "page",
    })).toBe(address);
  });

  test("ignores a leftover version, mode and path", () => {
    expect(readReviewLocation("?project=prj_1&artifact=art_1&version=ver_1&mode=annotate&path=a.html&view=page"))
      .toEqual({artifactId: "art_1", mode: "interact", path: null, projectId: "prj_1", versionId: null, view: "page"});
  });
});
