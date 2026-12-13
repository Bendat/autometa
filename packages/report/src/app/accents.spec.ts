import { REPORT_ACCENTS } from "@autometa/config";
import { describe, expect, it } from "vitest";

import { ACCENTS, DEFAULT_ACCENT } from "./accent-palette.js";

describe("the accent palette", () => {
  it("has exactly the accents the config accepts, in the same order", () => {
    expect(Object.keys(ACCENTS)).toEqual([...REPORT_ACCENTS]);
  });

  it("defaults to the first, indigo", () => {
    expect(DEFAULT_ACCENT).toBe("indigo");
    expect(REPORT_ACCENTS[0]).toBe(DEFAULT_ACCENT);
  });

  it("gives every accent a light and a dark theme of four colours", () => {
    for (const palette of Object.values(ACCENTS)) {
      for (const theme of [palette.light, palette.dark]) {
        expect(Object.keys(theme).sort()).toEqual([
          "accent",
          "sel",
          "soft",
          "text",
        ]);
        for (const colour of Object.values(theme)) {
          expect(colour).toMatch(/^#[0-9a-f]{6}$/);
        }
      }
    }
  });
});
