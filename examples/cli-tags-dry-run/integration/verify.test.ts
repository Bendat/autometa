/**
 * Playbook: asking "is this right yet?" with `autometa verify`.
 *
 * `verify` loads the project the way `autometa run` does, in stages: `parse` (config, step files, features),
 * `resolve` (every step has one definition its feature can see) and `bind` (the parameter types convert the
 * arguments the features give). It stops at the first stage that fails and runs nothing: no handler, no hook.
 * `--json` gives the same result as a versioned document an agent or a CI job can read.
 */
import { describe, expect, it } from "vitest";

import { autometa } from "./support/autometa-cli";

interface Report {
  schema: string;
  ok: boolean;
  exitCode: number;
  rev: string | null;
  stages: Array<{ name: string; ok?: boolean; skipped?: string }>;
  counts: { features: number; scenarios: number; steps: number; resolved: number; undefined: number; ambiguous: number; outOfScope: number; stepData: number };
  diagnostics: Array<{ id: string; stage: string; code: string; severity: string; message: string; location?: { file: string; line?: number } }>;
  next: Array<{ do: string; argv: string[] }>;
}

const json = async (...args: string[]): Promise<{ report: Report; exitCode: number; journal: readonly string[] }> => {
  const run = await autometa(["verify", "--json", ...args]);
  return { report: JSON.parse(run.output) as Report, exitCode: run.exitCode, journal: run.journal };
};

const states = (report: Report): Record<string, string> =>
  Object.fromEntries(report.stages.map((stage) => [stage.name, stage.skipped ?? (stage.ok ? "ok" : "failed")]));

describe("autometa verify", () => {
  it("passes for the project's own scenarios and runs nothing: no handler, no hook", async () => {
    const run = await autometa(["verify"]);

    expect(run.exitCode, run.output).toBe(0);
    expect(run.output).toContain("ok: nothing to fix.");
    expect(run.output).toMatch(/parse\s+ok/u);
    expect(run.output).toMatch(/bind\s+ok/u);
    expect(run.journal).toEqual([]);
    expect(run.scenarios).toEqual([]);
  });

  it("stops at resolve for the work-in-progress scenarios, with file and line, and exits 4", async () => {
    const run = await autometa(["verify", "-t", "@wip"]);

    expect(run.exitCode, run.output).toBe(4);
    expect(run.output).toMatch(/resolve\s+failed/u);
    expect(run.output).toMatch(/bind\s+skipped\s+blocked-by:resolve/u);
    expect(run.output).toContain("line 8  Given the coffee bar is opne");
    expect(run.output).toContain("line 14  When I order 1 mocha");
    expect(run.output).toContain("line 19  When I leave a 2 EUR tip");
    expect(run.output).toContain("AM2102");
    expect(run.output).toContain("Rerun: autometa verify -t @wip");
    expect(run.journal).toEqual([]);
  });

  it("--json is a versioned document: stages, counts, numbered diagnostics and the rerun command", async () => {
    const { report, exitCode } = await json("-t", "@wip");

    expect(exitCode).toBe(4);
    expect(report.schema).toBe("autometa.verify/v1");
    expect(report.ok).toBe(false);
    expect(report.exitCode).toBe(4);
    expect(report.rev).toMatch(/^[0-9a-f]+$/u);
    expect(states(report)).toEqual({ parse: "ok", resolve: "failed", bind: "blocked-by:resolve" });
    expect(report.counts).toMatchObject({ features: 1, scenarios: 3, undefined: 2, ambiguous: 1 });
    expect(report.diagnostics.map((entry) => [entry.id, entry.code, entry.location])).toEqual([
      ["d1", "AM2101", { file: "features/menu-wip.feature", line: 8 }],
      ["d2", "AM2101", { file: "features/menu-wip.feature", line: 14 }],
      ["d3", "AM2102", { file: "features/menu-wip.feature", line: 19 }],
    ]);
    expect(report.next).toEqual([{ do: "rerun", argv: ["autometa", "verify", "-t", "@wip", "--json"] }]);
  });

  it("--all-stages runs bind on what resolved", async () => {
    const { report } = await json("-t", "@wip", "--all-stages");

    expect(states(report)).toEqual({ parse: "ok", resolve: "failed", bind: "ok" });
  });

  it("narrows to what a tag expression selects, as run does", async () => {
    const { report } = await json("-t", "@wip and @typo");

    expect(report.diagnostics.map((entry) => entry.code)).toEqual(["AM2101"]);
    expect(report.counts.scenarios).toBe(1);
  });

  it("reports the same project the same way on every run, rev included", async () => {
    const first = await json("-t", "@wip");
    const second = await json("-t", "@wip");

    expect(second.report.rev).toBe(first.report.rev);
    expect(second.report.diagnostics).toEqual(first.report.diagnostics);
  });

  describe("a project that does not load stops at parse", () => {
    it("exits 2 with AM1001 when the config named with -c is missing", async () => {
      const { report, exitCode } = await json("-c", "configs/missing.config.ts");

      expect(exitCode).toBe(2);
      expect(report.rev).toBeNull();
      expect(states(report)).toEqual({ parse: "failed", resolve: "blocked-by:parse", bind: "blocked-by:parse" });
      expect(report.diagnostics.map((entry) => entry.code)).toEqual(["AM1001"]);
    });

    it("exits 2 with AM1004 for a config key that is misspelt", async () => {
      const { report, exitCode } = await json("-c", "configs/autometa.typo.config.ts");

      expect(exitCode).toBe(2);
      expect(report.diagnostics[0]).toMatchObject({ code: "AM1004", stage: "parse", severity: "error" });
    });

    it("exits 3 with AM1109 when a support file throws while it loads", async () => {
      const { report, exitCode } = await json("-c", "configs/autometa.load-error.config.ts");

      expect(exitCode).toBe(3);
      expect(report.diagnostics[0]).toMatchObject({ code: "AM1109", stage: "parse" });
      expect(report.diagnostics[0]?.location?.file).toContain("throws.ts");
    });

    it("exits 3 with AM1002 when the config itself throws, without the machine's folder in the report", async () => {
      const { report, exitCode } = await json("-c", "configs/autometa.throws.config.ts");

      expect(exitCode).toBe(3);
      expect(report.diagnostics[0]).toMatchObject({ code: "AM1002", stage: "parse" });
      // Paths in the report are relative to the project root, the config's folder (`configs/`), wherever verify runs from.
      expect(report.diagnostics[0]?.location?.file).toBe("autometa.throws.config.ts");
      expect(report.diagnostics[0]?.message).toContain('"autometa.throws.config.ts"');
      expect(report.diagnostics[0]?.message).not.toContain(process.cwd());
    });

    it("exits 2 with AM1201 for a group the config does not declare", async () => {
      const { report, exitCode } = await json("-c", "configs/autometa.groups.config.ts", "-g", "billing");

      expect(exitCode).toBe(2);
      expect(report.diagnostics[0]).toMatchObject({ code: "AM1201", stage: "parse" });
    });
  });
});
