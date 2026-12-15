import type { LoadedProject } from "@autometa/project";
import { describe, expect, it } from "vitest";

import { effectiveTags, exclusionLine } from "./tag-filter";

const loadedWith = (test: { tagFilter?: string; exclude?: string }): LoadedProject =>
  ({ resolved: { test } }) as unknown as LoadedProject;

describe("effectiveTags", () => {
  it("is the configured selection when nothing is typed, and no exclusion", () => {
    expect(effectiveTags(loadedWith({ tagFilter: "@smoke" }), undefined, {})).toEqual({
      tags: "@smoke",
      selection: "@smoke",
      exclude: undefined,
      explicit: undefined,
    });
  });

  it("keeps test.exclude when --tags replaces the selection", () => {
    const result = effectiveTags(loadedWith({ tagFilter: "@api", exclude: "@wip" }), "@smoke", {});
    expect(result).toEqual({
      tags: "(@smoke) and not (@wip)",
      selection: "@smoke",
      exclude: "@wip",
      explicit: "@smoke",
    });
  });

  it("keeps it when AUTOMETA_TAGS or CUCUMBER_FILTER_TAGS selects", () => {
    expect(effectiveTags(loadedWith({ exclude: "@wip" }), undefined, { AUTOMETA_TAGS: "@a or @b" }).tags).toBe(
      "(@a or @b) and not (@wip)"
    );
    expect(effectiveTags(loadedWith({ exclude: "@wip" }), undefined, { CUCUMBER_FILTER_TAGS: "@slow" }).tags).toBe(
      "(@slow) and not (@wip)"
    );
  });

  it("is not (exclusion) when only test.exclude is set", () => {
    const result = effectiveTags(loadedWith({ exclude: "@wip" }), undefined, {});
    expect(result.tags).toBe("not (@wip)");
    expect(result.selection).toBeUndefined();
    expect(result.exclude).toBe("@wip");
  });

  it("is undefined when there is neither", () => {
    expect(effectiveTags(loadedWith({}), undefined, {}).tags).toBeUndefined();
  });

  it("refuses a selection that does not parse with AM1206, naming where it came from", () => {
    expect(() => effectiveTags(loadedWith({ exclude: "@wip" }), "@a and", {})).toThrow(/AM1206.*"@a and" \(from --tags\)/su);
  });

  it("refuses an exclusion that does not parse with AM1206, naming test.exclude", () => {
    expect(() => effectiveTags(loadedWith({ exclude: "(@wip" }), undefined, {})).toThrow(
      /AM1206.*"\(@wip" \(from test\.exclude in the config\)/su
    );
  });
});

describe("exclusionLine", () => {
  it("names the exclusion", () => {
    expect(exclusionLine("@wip")).toBe("Excluding @wip (test.exclude)");
    expect(exclusionLine("@wip or @quarantine")).toBe("Excluding @wip or @quarantine (test.exclude)");
  });
});
