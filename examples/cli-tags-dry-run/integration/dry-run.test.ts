/**
 * Playbook: `autometa run --dry-run` (standalone runtime).
 *
 * A dry run loads config, steps, parameter types and features, then resolves every step of
 * every selected scenario. It must not run any step handler or hook: every handler and hook in
 * this project writes to a journal, and the journal must stay empty. Undefined and ambiguous
 * steps are reported with file:line and make the command exit non-zero.
 */
import { describe, expect, it } from "vitest";

import { autometa, executedWork, lineOf, standaloneSummary } from "./support/autometa-cli";

const WIP = "features/menu-wip.feature";

function location(text: string): string {
  // Steps are indented four spaces, so the step keyword starts at column 5.
  return `${WIP}:${lineOf(WIP, text)}:5`;
}

describe("autometa run --dry-run (standalone)", () => {
  it("exits 0 when every selected step resolves, without running any handler or hook", async () => {
    const run = await autometa(["run", "--standalone", "--dry-run"]);

    expect(run.exitCode, run.output).toBe(0);
    expect(executedWork(run)).toEqual([]);
    expect(run.output).toContain("(pending: dry run)");
    expect(standaloneSummary(run.output)).not.toHaveProperty("Failed");
    expect(standaloneSummary(run.output)).not.toHaveProperty("Passed");
  });

  it("resolves custom parameter types and optional text: --dry-run --tags @slow", async () => {
    // "I order 12 flat whites" only resolves through "I order {int} {drink}(s)", where {drink}
    // is the custom parameter type registered in src/support/parameter-types.ts.
    const run = await autometa(["run", "--standalone", "--dry-run", "--tags", "@slow"]);

    expect(run.exitCode, run.output).toBe(0);
    expect(executedWork(run)).toEqual([]);
  });

  it("reports undefined and ambiguous steps with file:line and exits non-zero: --dry-run --tags @wip", async () => {
    const run = await autometa(["run", "--standalone", "--dry-run", "--tags", "@wip"]);

    expect(run.exitCode, run.output).not.toBe(0);
    expect(standaloneSummary(run.output)).toMatchObject({ Failed: 3 });

    // A typo: undefined, with the closest registered expression suggested.
    expect(run.output).toContain(`Undefined step at ${location("the coffee bar is opne")}`);
    expect(run.output).toMatch(/Given the coffee bar is opne\s+Did you mean:\s+- Given the coffee bar is open/);

    // A value the custom {drink} parameter type does not accept: undefined.
    expect(run.output).toContain(`Undefined step at ${location("I order 1 mocha")}`);
    // Parameters cost nothing when ranking, so the {drink} expression is still suggested.
    expect(run.output).toMatch(/When I order 1 mocha\s+Did you mean:\s+- When I order \{int\} \{drink\}\(s\)/);

    // Two definitions match ({int} and {float}): ambiguous, listing both.
    expect(run.output).toContain(`Ambiguous step at ${location("I leave a 2 EUR tip")}`);
    expect(run.output).toContain("Matched by:");
    expect(run.output).toContain("When I leave a {int} EUR tip");
    expect(run.output).toContain("When I leave a {float} EUR tip");

    // Even failing scenarios ran nothing: no handler, no hook.
    expect(executedWork(run)).toEqual([]);
  });

  it("only reports issues in the scenarios the tag expression selects: --dry-run --tags \"@wip and @typo\"", async () => {
    const run = await autometa(["run", "--standalone", "--dry-run", "--tags", "@wip and @typo"]);

    expect(run.exitCode, run.output).not.toBe(0);
    expect(standaloneSummary(run.output)).toMatchObject({ Failed: 1 });
    expect(run.output).toContain(`Undefined step at ${location("the coffee bar is opne")}`);
    expect(run.output).not.toContain("I order 1 mocha");
    expect(run.output).not.toContain("Ambiguous step");
    expect(executedWork(run)).toEqual([]);
  });

  it("honours AUTOMETA_TAGS in a dry run: AUTOMETA_TAGS=@ambiguous autometa run --dry-run", async () => {
    const run = await autometa(["run", "--standalone", "--dry-run"], { env: { AUTOMETA_TAGS: "@ambiguous" } });

    expect(run.exitCode, run.output).not.toBe(0);
    expect(run.output).toContain(`Ambiguous step at ${location("I leave a 2 EUR tip")}`);
    expect(run.output).not.toContain("Undefined step");
    expect(executedWork(run)).toEqual([]);
  });

  it("normal runs do not check for ambiguity: the first matching definition runs", async () => {
    // Ambiguity is only reported by dry runs; a normal run keeps first-match behaviour.
    const run = await autometa(["run", "--standalone", "--tags", "@ambiguous"]);

    expect(run.exitCode, run.output).toBe(0);
    const tipSteps = run.journal.filter((line) => line.startsWith("step:I leave a 2 EUR tip"));
    expect(tipSteps).toHaveLength(1);
  });
});
