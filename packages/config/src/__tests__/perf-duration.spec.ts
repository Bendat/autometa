import { describe, expect, it } from "vitest";

import { parsePerfDuration, perfDurationMs } from "../perf-duration";

describe("a duration under perf", () => {
  it.each([
    [1500, 1500],
    [0, 0],
    ["500ms", 500],
    ["1.5s", 1500],
    [" 2 m ", 120_000],
    ["1h", 3_600_000],
    ["1m30s", 90_000],
    ["1h15m", 4_500_000],
    ["1h30s", 3_630_000],
    ["1h2m3s", 3_723_000],
  ])("reads %j as %i ms", (value, ms) => {
    expect(parsePerfDuration(value)).toBe(ms);
  });

  it.each(["", "soon", "500", "30sec", "1m30", "30s1m", "1.5m30s", "1s500ms", "-5s", -1, Number.NaN, Infinity, true, undefined])(
    "reads %j as none",
    (value) => {
      expect(parsePerfDuration(value)).toBeUndefined();
    }
  );

  it("refuses one that is not with AM1007", () => {
    expect(() => perfDurationMs("soon")).toThrow(/^AM1007: "soon" is not a duration/u);
  });
});
