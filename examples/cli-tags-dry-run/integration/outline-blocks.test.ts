/**
 * Playbook: an outline whose Examples blocks the tag expression only partly keeps.
 *
 * `configs/outline-blocks` has one outline with an `@smoke` Examples block whose rows have steps and a `@wip`
 * block whose row ("a kettle") has none. The project's default tag filter is `not @wip`, so the run executes
 * the `@smoke` rows and the plan, which resolves a scenario from the rows that run, has nothing to say about
 * the other block. Selecting `@wip` runs that block, and then the undefined step is reported.
 */
import { describe, expect, it } from "vitest";

import { autometa } from "./support/autometa-cli";

const PROJECT = "configs/outline-blocks";

describe("an outline with an excluded Examples block", () => {
  it("runs the rows of the kept block under Vitest, with nothing reported for the excluded one", async () => {
    const run = await autometa(["run"], { cwd: PROJECT });

    expect(run.exitCode, run.output).toBe(0);
    expect(run.journal).toEqual(["returned: coffee machine", "returned: grinder"]);
    expect(run.output).not.toMatch(/undefined step/iu);
    expect(run.output).not.toContain("kettle");
  });

  it("runs the same rows in the standalone runtime", async () => {
    const run = await autometa(["run", "--standalone"], { cwd: PROJECT });

    expect(run.exitCode, run.output).toBe(0);
    expect(run.journal).toEqual(["returned: coffee machine", "returned: grinder"]);
    // The reporter counts the excluded row as not selected; no step is reported undefined.
    expect(run.output).toContain("Passed: 2 | Not selected: 1");
    expect(run.output).not.toMatch(/undefined step/iu);
  });

  it("verify passes for the kept rows and says nothing of the excluded one", async () => {
    const run = await autometa(["verify"], { cwd: PROJECT });

    expect(run.exitCode, run.output).toBe(0);
    expect(run.output).not.toContain("kettle");
  });

  it("steps reports no undefined step under the tag filter, and the kettle row when -t @wip selects it", async () => {
    const kept = await autometa(["steps", "-t", "@smoke"], { cwd: PROJECT });
    expect(kept.exitCode, kept.output).toBe(0);
    expect(kept.output).not.toContain("kettle");

    const wip = await autometa(["steps", "-t", "@wip"], { cwd: PROJECT });
    expect(wip.output).toContain("kettle");
  });
});
