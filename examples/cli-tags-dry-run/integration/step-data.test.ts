/**
 * Playbook: a table the feature gives a step that declares none, found before the run (AM2302).
 *
 * `configs/step-data-mismatch` is a project of its own. One step declares its table (`{ table: tableOf() }`) and its scenario
 * passes. Another declares none, and its feature gives it a table. `autometa verify` binds every step to its definition,
 * so it reports AM2302 at the feature's line, names the definition, and exits 4 without running anything. A run without
 * `verify` still fails that scenario with the same code when the step starts.
 */
import { describe, expect, it } from "vitest";

import { autometa, standaloneSummary } from "./support/autometa-cli";

const PROJECT = "configs/step-data-mismatch";

interface Report {
  ok: boolean;
  exitCode: number;
  stages: Array<{ name: string; ok?: boolean; skipped?: string }>;
  diagnostics: Array<{ code: string; stage: string; severity: string; message: string; location?: { file: string; line?: number }; details?: { step?: string; definition?: { file: string; line?: number } } }>;
}

describe("verify binds a step's table and doc string to its definition before anything runs", () => {
  it("reports AM2302 at the feature line, names the definition, and exits 4 with nothing run", async () => {
    const run = await autometa(["verify"], { cwd: PROJECT });

    expect(run.exitCode, run.output).toBe(4);
    expect(run.output).toMatch(/resolve\s+failed/u);
    expect(run.output).toContain("features/refills.feature");
    expect(run.output).toContain("line 11  Then the shop shows today's opening hours");
    expect(run.output).toContain("AM2302");
    expect(run.output).toContain("steps/root.steps.ts");
    expect(run.journal).toEqual([]);
  });

  it("--json gives the code, the feature's file and line, and the definition's location", async () => {
    const run = await autometa(["verify", "--json"], { cwd: PROJECT });
    const report = JSON.parse(run.output) as Report;

    expect(run.exitCode).toBe(4);
    expect(report.ok).toBe(false);
    expect(report.diagnostics).toHaveLength(1);
    expect(report.diagnostics[0]).toMatchObject({
      code: "AM2302",
      stage: "resolve",
      severity: "error",
      location: { file: "features/refills.feature", line: 11 },
      details: { step: "Then the shop shows today's opening hours", definition: { file: "steps/root.steps.ts" } },
    });
  });
});

describe("a run without verify fails the same way when the step starts", () => {
  it("the preflight prints the finding and the run goes on: the scenario with the table passes, the other fails with AM2302", async () => {
    const run = await autometa(["run", "--standalone"], { cwd: PROJECT });

    expect(run.exitCode, run.output).toBe(1);
    expect(run.output).toContain("Preflight: 1 step whose table or doc string does not fit its definition.");
    expect(standaloneSummary(run.output)).toMatchObject({ Total: 2, Passed: 1, Failed: 1 });
    expect(run.journal).toContain("refills: 1");
    expect(run.journal).not.toContain("opening hours shown");
  });

  it("--no-preflight: the step itself fails with AM2302, before its handler", async () => {
    const run = await autometa(["run", "--standalone", "--no-preflight"], { cwd: PROJECT });

    expect(run.exitCode, run.output).toBe(1);
    expect(run.output).toContain("AM2302");
    expect(standaloneSummary(run.output)).toMatchObject({ Total: 2, Passed: 1, Failed: 1 });
    expect(run.journal).not.toContain("opening hours shown");
  });
});
