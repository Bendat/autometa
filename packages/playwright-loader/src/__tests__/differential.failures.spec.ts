import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { conformanceProjects, type ConformanceProject } from "@autometa/project/testing";

import { driveProject, sorted, workDir } from "./differential-harness";

describe("playwright and the manifest: failures name their code", () => {
  const scoped = conformanceProjects.find((project) => project.name === "scope/scoped-groups") as ConformanceProject;
  const rename = (dir: string): void => {
    const file = join(dir, "suite.ts");
    writeFileSync(file, readFileSync(file, "utf8").replace("the service is up", "the service is running"));
  };

  it("a manifest that no longer matches the step files stops the feature with AM1010", async () => {
    const outcome = await driveProject(scoped, "definitions-manifest", {
      directory: join(workDir, "stale"),
      afterManifest: rename,
    });
    expect(outcome.output).toContain("AM1010");
    expect(outcome.output).toContain("suite.ts");
    expect(outcome.scenarios.some((scenario) => scenario.status === "passed")).toBe(false);
  }, 180_000);

  it("a static manifest is never stale, whatever changes in the step files", async () => {
    const outcome = await driveProject(scoped, "static-manifest", {
      directory: join(workDir, "static-edit"),
      afterManifest: rename,
    });
    expect(outcome.output).not.toContain("AM1010");
  }, 180_000);

  it("a manifest that does not exist stops the run with AM1011", async () => {
    const outcome = await driveProject(scoped, "no-manifest", {
      directory: join(workDir, "missing"),
      manifest: "missing",
    });
    expect(outcome.output).toContain("AM1011");
    expect(outcome.scenarios.every((scenario) => scenario.status === "failed")).toBe(true);
  }, 180_000);

  it("a config file that throws stops the feature with AM1002 and names the config file", async () => {
    const outcome = await driveProject(scoped, "no-manifest", {
      directory: join(workDir, "config-throws"),
      afterManifest: (dir) => {
        const file = join(dir, "autometa.config.ts");
        writeFileSync(file, `throw new Error("ORDERS_API_URL is not set");\n${readFileSync(file, "utf8")}`);
      },
    });
    expect(outcome.output).toContain("AM1002");
    expect(outcome.output).toContain("autometa.config.ts");
    expect(outcome.output).toContain("ORDERS_API_URL is not set");
    expect(outcome.scenarios.some((scenario) => scenario.status === "passed")).toBe(false);
  }, 180_000);

  it("a feature that declares the run stops with AM2534, and nothing of the run is built (D-109)", async () => {
    const declared = conformanceProjects.find((project) => project.name === "behaviour/tree-run-scope") as ConformanceProject;
    const outcome = await driveProject(declared, "no-manifest", { directory: join(workDir, "run-scope") });
    expect(outcome.output).toContain("AM2534");
    expect(outcome.output).toContain("on Playwright no one process is sure to run all of it");
    expect(outcome.output).toContain("it is what Playwright keeps, for one worker process.");
    expect(outcome.output).toContain('the run-scoped fixture "licence" of "root"');
    expect(outcome.output).toContain('BeforeRun of "root"');
    expect(outcome.output).toContain('AfterRun of "root"');
    expect(sorted(outcome).scenarios).toEqual([
      { file: "features/one.feature", title: "features/one.feature", status: "failed" },
      { file: "features/two.feature", title: "features/two.feature", status: "failed" },
    ]);
    expect(outcome.trace).toEqual([]);
  }, 180_000);
});
