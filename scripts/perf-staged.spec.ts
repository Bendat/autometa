import { describe, expect, it } from "vitest";

import { PERF_STAGED } from "./perf-staged";

describe("the perf staged list (D-227)", () => {
  it("is empty: performance mode is documented, so no check passes over any key, code or address of it", () => {
    expect([...PERF_STAGED]).toEqual([]);
  });
});
