import { join } from "node:path";
import { describe, expect, it } from "vitest";

import type { ConformanceProject } from "@autometa/project/testing";

import { driveProject, workDir } from "./differential-harness";

describe("playwright loader: behaviour outside the kit", () => {
  const base: ConformanceProject = {
    name: "extra/config-and-spec-files",
    group: "behaviour",
    summary: "The config reaches the executor, and test files in a steps root are not step files.",
    files: {
      "support/trace.ts": `import { appendFileSync } from "node:fs";
export const trace = (label: string): void => {
  const file = process.env.AUTOMETA_KIT_TRACE;
  if (file) appendFileSync(file, label + "\\n");
};
`,
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";
export default defineConfig({
  default: { runner: "playwright", roots: { features: ["features"], steps: ["steps"] }, test: { tagFilter: "@keep" } },
});
`,
      "steps/suite.ts": `import { defineSuite } from "@autometa/suite-tree";
export const root = defineSuite({});
export const { Given } = root;
`,
      "steps/main.steps.ts": `import { Given } from "./suite";
import { trace } from "../support/trace";
Given("a step runs", () => trace("step"));
`,
      // A test of the step code itself, next to it. It is not a step file and must never be imported.
      "steps/main.steps.spec.ts": `import { appendFileSync } from "node:fs";
appendFileSync(process.env.AUTOMETA_KIT_TRACE as string, "SPEC FILE WAS IMPORTED\\n");
export {};
`,
      "features/tagged.feature": `Feature: Tagged

  @keep
  Scenario: kept
    Given a step runs

  @drop
  Scenario: dropped
    Given a step runs
`,
    },
    expect: { model: { features: {} }, scenarios: [], trace: [] },
  };

  it("applies the config's test.tagFilter", async () => {
    const current = await driveProject(base, "no-manifest", { directory: join(workDir, "extra-current") });
    // Both scenarios are in the feature; the bridge honours @keep.
    expect(current.trace.filter((label) => label === "step")).toHaveLength(1);
    expect(current.scenarios.filter((scenario) => scenario.status === "passed")).toEqual([
      { file: "features/tagged.feature", title: "kept", status: "passed" },
    ]);
  }, 180_000);

  it("AUTOMETA_TAGS still overrides the config's tag filter at run time", async () => {
    const outcome = await driveProject(base, "no-manifest", {
      directory: join(workDir, "extra-tags"),
      env: { AUTOMETA_TAGS: "@drop" },
    });
    expect(outcome.scenarios.filter((scenario) => scenario.status === "passed")).toEqual([
      { file: "features/tagged.feature", title: "dropped", status: "passed" },
    ]);
  }, 180_000);

  it("does not import a spec file that sits in a steps root", async () => {
    const outcome = await driveProject(base, "no-manifest", { directory: join(workDir, "extra-spec") });
    expect(outcome.trace).not.toContain("SPEC FILE WAS IMPORTED");
    expect(outcome.trace).toContain("step");
  }, 180_000);
});
