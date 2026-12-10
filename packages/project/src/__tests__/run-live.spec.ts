import { describe, expect, it } from "vitest";

import { emptyDefinitions, scopeIndexFor, toProjectPath } from "../run";

const ROOT = "/repo";

describe("toProjectPath", () => {
  it("makes a file relative to the project root with forward slashes", () => {
    expect(toProjectPath("/repo", "/repo/steps/a.ts")).toBe("steps/a.ts");
    expect(toProjectPath("/repo/", "/repo/steps/a.ts")).toBe("steps/a.ts");
    expect(toProjectPath("/repo", "file:///repo/steps/a.ts?v=1")).toBe("steps/a.ts");
    expect(toProjectPath("C:\\repo", "C:\\repo\\steps\\a.ts")).toBe("steps/a.ts");
    expect(toProjectPath("C:\\repo", "C:\\repo\\src\\x.steps.ts")).toBe("src/x.steps.ts");
  });

  it("leaves a file outside the root as it is, and never matches a sibling folder that shares a prefix", () => {
    expect(toProjectPath("/repo", "/other/a.ts")).toBe("/other/a.ts");
    expect(toProjectPath("/repo", "/repository/a.ts")).toBe("/repository/a.ts");
    expect(toProjectPath("/repo", "node:internal/steps")).toBe("node:internal/steps");
  });
});

describe("scopeIndexFor", () => {
  it("builds the scope rules' view from the config data, and copes with no data", () => {
    const built = scopeIndexFor(ROOT, { roots: { features: ["features"] }, modules: { stepScoping: "scoped", groups: { api: { root: "groups/api" } } } });
    expect(built.scoped).toBe(true);
    expect(scopeIndexFor(ROOT, undefined).scoped).toBe(false);
    expect(scopeIndexFor(ROOT, { runner: "vitest" }).groups).toEqual([]);
  });
});

describe("emptyDefinitions", () => {
  it("is what a load that found no suite tree registered: nothing to bind", () => {
    const empty = emptyDefinitions(ROOT, scopeIndexFor(ROOT, undefined));
    expect(empty.steps).toEqual([]);
    expect(empty.hooks).toEqual([]);
    expect(empty.definitions).toEqual([]);
    expect(empty.idOf.size).toBe(0);
  });
});
