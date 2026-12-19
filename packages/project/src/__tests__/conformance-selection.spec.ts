import { describe, expect, it } from "vitest";

import { conformanceProjects, selectConformanceProjects } from "../testing";

describe("selectConformanceProjects (AUTOMETA_CONFORMANCE)", () => {
  it("returns every project when the variable is unset, empty or full", () => {
    expect(selectConformanceProjects({})).toBe(conformanceProjects);
    expect(selectConformanceProjects({ AUTOMETA_CONFORMANCE: "" })).toBe(conformanceProjects);
    expect(selectConformanceProjects({ AUTOMETA_CONFORMANCE: "full" })).toBe(conformanceProjects);
  });

  it("returns only the projects marked platformDelta, each with a reason, for platform", () => {
    const subset = selectConformanceProjects({ AUTOMETA_CONFORMANCE: "platform" });
    expect(subset.map((project) => project.name).sort()).toEqual([
      "behaviour/project-root",
      "behaviour/tree-world",
      "resolution/named-config",
      "resolution/profile-env-var",
      "resolution/support-root",
      "scope/hoisted-directory",
      "scope/scoped-groups",
    ]);
    for (const project of subset) {
      expect(project.platformDelta?.length, `${project.name} says why it is in the subset`).toBeGreaterThan(0);
    }
    expect(subset.length).toBeLessThan(conformanceProjects.length);
  });

  it("refuses a value it does not know, so a typo never runs the wrong set", () => {
    expect(() => selectConformanceProjects({ AUTOMETA_CONFORMANCE: "plaftorm" })).toThrow(/AUTOMETA_CONFORMANCE/u);
  });
});
