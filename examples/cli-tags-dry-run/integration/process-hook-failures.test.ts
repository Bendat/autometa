/**
 * Playbook: a feature or process hook that throws fails the run.
 *
 * `configs/process-hooks` is a suite whose `BeforeAll`, `BeforeFeature`, `AfterAll` and a worker fixture's teardown each
 * throw when PLAYBOOK_FAIL names them. Unset, the project is green.
 *
 * - A failed `BeforeAll` or `BeforeFeature` fails every scenario that needs it, with the hook's error, runs none of
 *   their steps, and exits 1.
 * - A failed `AfterAll`, or a fixture teardown that fails with the process, leaves the scenarios' results alone but
 *   exits 1, and the summary names the hook (or the teardown) and its error.
 */
import { describe, expect, it } from "vitest";

import { autometa, lineOf, standaloneSummary } from "./support/autometa-cli";

const PROJECT = "configs/process-hooks";

const standalone = (failing?: string) =>
  autometa(["run", "--standalone"], { cwd: PROJECT, ...(failing !== undefined ? { env: { PLAYBOOK_FAIL: failing } } : {}) });

/** The `✗` lines the standalone summary prints for a hook or teardown that failed. */
const failureLines = (output: string): string[] => output.split("\n").filter((line) => line.startsWith("✗"));

describe("a failing feature or process hook, in the standalone runtime", () => {
  it("is green when no hook is asked to fail", async () => {
    const run = await standalone();

    expect(run.exitCode, run.output).toBe(0);
    expect(standaloneSummary(run.output)).toMatchObject({ Total: 3, Passed: 3 });
    expect(failureLines(run.output)).toEqual([]);
    expect(run.journal).toHaveLength(3);
  });

  it.each(["BeforeAll", "BeforeFeature"])("a failing %s fails every scenario that needs it and exits 1", async (hook) => {
    const run = await standalone(hook);

    expect(run.exitCode, run.output).toBe(1);
    expect(standaloneSummary(run.output)).toMatchObject({ Total: 3, Failed: 3 });
    expect(run.output).toContain(`${hook} failed: the till would not start`);
    // No step ran: the set-up they depend on did not finish.
    expect(run.journal).toEqual([]);
  });

  it("a failing AfterAll leaves the scenarios passed, names the hook and exits 1", async () => {
    const run = await standalone("AfterAll");

    expect(run.exitCode, run.output).toBe(1);
    expect(standaloneSummary(run.output)).toMatchObject({ Total: 3, Passed: 3 });
    const lines = failureLines(run.output);
    expect(lines).toHaveLength(1);
    // The line names the hook, the place it was declared and its error.
    const declared = lineOf(`${PROJECT}/steps/suite.ts`, "root.AfterAll(");
    expect(lines[0]).toBe(`✗ AfterAll (steps/suite.ts:${declared}) failed: AfterAll failed: the till would not start`);
    expect(run.journal).toHaveLength(3);
  });

  it("a fixture teardown that fails with the process leaves the scenarios passed and exits 1", async () => {
    const run = await standalone("teardown");

    expect(run.exitCode, run.output).toBe(1);
    expect(standaloneSummary(run.output)).toMatchObject({ Total: 3, Passed: 3 });
    const lines = failureLines(run.output);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("A teardown failed:");
    expect(lines[0]).toContain("teardown failed: the till would not start");
  });
});
