/**
 * `autometa steps` against the example project, as a person runs it: the exit code is 4 when a step is undefined,
 * ambiguous or out of scope (as for `verify`), and `--json` prints the same document head as `verify` and `list`
 * for every exit code, so a script reads `ok` and then `diagnostics`.
 */
import { describe, expect, it } from "vitest";

import { autometa } from "./support/autometa-cli";

interface Document {
  schema: string;
  autometaVersion: string;
  ok: boolean;
  exitCode: number;
  profile: string | null;
  tags: string | null;
  selection: { groups: string[]; modules: string[]; paths: string[] };
  diagnostics: Array<{ id: string; code: string; severity: string; location?: { file: string; line?: number } }>;
  counts?: Record<string, number>;
}

const HEAD = ["schema", "autometaVersion", "ok", "exitCode", "profile", "tags", "selection", "diagnostics"];

const json = async (command: string, ...args: string[]): Promise<{ document: Document; exitCode: number }> => {
  const run = await autometa([command, "--json", ...args]);
  // `output` is stdout and stderr together: it parses only when nothing was written to stderr.
  return { document: JSON.parse(run.output) as Document, exitCode: run.exitCode };
};

describe("autometa steps", () => {
  it("passes for the project's own scenarios", async () => {
    const run = await autometa(["steps"]);

    expect(run.exitCode, run.output).toBe(0);
  });

  it("exits 4 for undefined and ambiguous steps without --strict, and names them", async () => {
    const run = await autometa(["steps", "-t", "@wip"]);

    expect(run.exitCode, run.output).toBe(4);
    expect(run.output).toContain("Undefined steps (2)");
    expect(run.output).toContain("Ambiguous steps (1)");
  });

  it("--json says so in the document: ok is false and the findings are its diagnostics", async () => {
    const { document, exitCode } = await json("steps", "-t", "@wip");

    expect(exitCode).toBe(4);
    expect(Object.keys(document).slice(0, 8)).toEqual(HEAD);
    expect(document).toMatchObject({ schema: "autometa.steps/v1", ok: false, exitCode: 4, tags: "@wip" });
    expect(document.diagnostics.map((entry) => [entry.id, entry.code, entry.severity, entry.location])).toEqual([
      ["d1", "AM2101", "error", { file: "features/menu-wip.feature", line: 8 }],
      ["d2", "AM2101", "error", { file: "features/menu-wip.feature", line: 14 }],
      ["d3", "AM2102", "error", { file: "features/menu-wip.feature", line: 19 }],
    ]);
    expect(document.counts).toMatchObject({ scenarios: 3, undefined: 2, ambiguous: 1 });
  });

  it("counts and finds what verify counts and finds", async () => {
    const steps = await json("steps", "-t", "@wip");
    const verify = await json("verify", "-t", "@wip");

    for (const key of ["features", "scenarios", "steps", "resolved", "undefined", "ambiguous", "outOfScope", "stepData"]) {
      expect(steps.document.counts?.[key], key).toBe(verify.document.counts?.[key]);
    }
    expect(steps.document.diagnostics.map((entry) => [entry.code, entry.location])).toEqual(
      verify.document.diagnostics.map((entry) => [entry.code, entry.location])
    );
  });

  it("--json prints the head for a selection error, with nothing on stderr", async () => {
    const { document, exitCode } = await json("steps", "-c", "configs/autometa.groups.config.ts", "-g", "billing");

    expect(exitCode).toBe(2);
    expect(Object.keys(document)).toEqual(HEAD);
    expect(document).toMatchObject({ ok: false, exitCode: 2, profile: null });
    expect(document.diagnostics[0]).toMatchObject({ id: "d1", code: "AM1201", severity: "error" });
  });
});

describe("autometa list --json", () => {
  it("starts with the same head, and prints it for a selection error too", async () => {
    const listing = await json("list", "-c", "configs/autometa.groups.config.ts");
    expect(listing.exitCode).toBe(0);
    expect(Object.keys(listing.document).slice(0, 8)).toEqual(HEAD);
    expect(listing.document).toMatchObject({ schema: "autometa.list/v1", ok: true, exitCode: 0, diagnostics: [] });

    const stopped = await json("list", "-c", "configs/autometa.groups.config.ts", "-g", "billing");
    expect(stopped.exitCode).toBe(2);
    expect(Object.keys(stopped.document)).toEqual(HEAD);
    expect(stopped.document.diagnostics[0]).toMatchObject({ code: "AM1201" });
  });
});
