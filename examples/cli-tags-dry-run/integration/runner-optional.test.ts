/**
 * Playbook: a config that names no runner runs on the built-in runtime.
 *
 * `configs/runner-optional` is a project of its own whose config has no `runner` key, with a
 * `vitest.config.ts` beside it that throws when it loads. `autometa run` without `--standalone`
 * runs the built-in runtime, and Vitest never starts. `runner: "standalone"` does the same, and
 * `--standalone` still overrides a config that names a host.
 */
import { describe, expect, it } from "vitest";

import { autometa, standaloneSummary } from "./support/autometa-cli";

const PROJECT = "configs/runner-optional";
const RAN = ["warm", "poured"];

describe("a config with no runner", () => {
  it("runs the built-in runtime: autometa run", async () => {
    const run = await autometa(["run"], { cwd: PROJECT });

    expect(run.exitCode, run.output).toBe(0);
    expect(run.journal).toEqual(RAN);
    expect(standaloneSummary(run.output)).toMatchObject({ Total: 1, Passed: 1 });
    expect(run.output).toContain("Scenario: An espresso is poured on the built-in runtime");
  });

  it("does not start Vitest, though a vitest.config.ts is in the project", async () => {
    const run = await autometa(["run"], { cwd: PROJECT });

    expect(run.output).not.toContain("Vitest started");
    expect(run.output).not.toMatch(/\bRUN\b.*v\d/u);
    expect(run.output).not.toMatch(/Test Files/u);
  });
});

describe("runner: \"standalone\"", () => {
  it("runs the built-in runtime: autometa run -c autometa.standalone.config.ts", async () => {
    const run = await autometa(["run", "-c", "autometa.standalone.config.ts"], { cwd: PROJECT });

    expect(run.exitCode, run.output).toBe(0);
    expect(run.journal).toEqual(RAN);
    expect(standaloneSummary(run.output)).toMatchObject({ Total: 1, Passed: 1 });
    expect(run.output).not.toContain("Vitest started");
  });
});
