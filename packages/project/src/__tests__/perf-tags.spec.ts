import { describe, expect, it } from "vitest";

import { isPerfTag, readPerfTag } from "../pure";

describe("the tags performance mode reads (D-204)", () => {
  it("are @perf and @perf:weight=<number>", () => {
    expect(readPerfTag("@perf")).toEqual({ kind: "member" });
    expect(readPerfTag("@perf:weight=3")).toEqual({ kind: "weight", weight: 3 });
    expect(readPerfTag("@perf:weight=0.5")).toEqual({ kind: "weight", weight: 0.5 });
  });

  it("read a weight that is not a number above 0 as a bad value", () => {
    for (const value of ["0", "-2", "abc", "", "Infinity"]) {
      expect(readPerfTag(`@perf:weight=${value}`)).toEqual({ kind: "bad-value", key: "weight", value });
    }
  });

  it("read any other @perf: tag as unknown, with the tag it most likely meant", () => {
    expect(readPerfTag("@perf:wieght=3")).toEqual({ kind: "unknown", suggestion: "@perf:weight=3" });
    expect(readPerfTag("@perf:weigth")).toEqual({ kind: "unknown", suggestion: "@perf:weight=<number>" });
    expect(readPerfTag("@perf:load")).toEqual({ kind: "unknown" });
    expect(readPerfTag("@perf:")).toEqual({ kind: "unknown" });
  });

  it("leave every other tag alone: tags are case-sensitive and the prefix is @perf:", () => {
    for (const tag of ["@Perf", "@Perf:weight=3", "@performance", "@perfect", "@perf-x", "@smoke"]) {
      expect(isPerfTag(tag)).toBe(false);
      expect(readPerfTag(tag)).toBeUndefined();
    }
    expect(isPerfTag("@perf")).toBe(true);
    expect(isPerfTag("@perf:load")).toBe(true);
  });
});
