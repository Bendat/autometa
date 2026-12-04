import { describe, expect, it } from "vitest";

import { capped, formatDuration, indent, plural } from "../describe";

describe("formatDuration", () => {
  it.each([
    [0, "0ms"],
    [850, "850ms"],
    [1000, "1s"],
    [5000, "5s"],
    [133_000, "2m 13s"],
    [3_723_000, "1h 2m 3s"],
    [90_061_250, "1d 1h 1m 1s 250ms"],
    [-2000, "2s"],
    [1.6, "2ms"],
  ])("%d ms reads %s", (milliseconds, text) => {
    expect(formatDuration(milliseconds)).toBe(text);
  });
});

describe("capped", () => {
  it("keeps short lists whole and says how many were cut from long ones", () => {
    expect(capped([1, 2, 3])).toEqual({ shown: [1, 2, 3], more: "" });
    expect(capped([1, 2, 3, 4], 3)).toEqual({ shown: [1, 2, 3], more: "... and 1 more" });
  });
});

describe("indent and plural", () => {
  it("indents non-blank lines only", () => {
    expect(indent("a\n\nb", 2)).toBe("  a\n\n  b");
  });

  it("uses the singular for one", () => {
    expect(plural(1, "item")).toBe("1 item");
    expect(plural(2, "item")).toBe("2 items");
    expect(plural(2, "property", "properties")).toBe("2 properties");
  });
});
