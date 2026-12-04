/**
 * Playbook: the same features through the Vitest integration.
 *
 * autometa.config.ts uses runner: "vitest", so `autometa run` (without --standalone) spawns
 * Vitest with vitest.config.ts and the @autometa/vitest-plugins plugin. The CLI passes
 * --tags to Vitest as AUTOMETA_TAGS and --dry-run as AUTOMETA_DRY_RUN=1; the plugin resolves
 * the config (and so the tag override) inside the Vitest process. Users who run Vitest
 * themselves can set the same variables.
 */
import { describe, expect, it } from "vitest";

import { autometa, executedWork, lineOf, vitestRun } from "./support/autometa-cli";
import { DEFAULT_SELECTION, LOYALTY, PAYMENTS, SMOKE } from "./support/scenarios";

const WIP = "features/menu-wip.feature";

function expectWipDiagnostics(output: string): void {
  expect(output).toContain(`Undefined step at ${WIP}:${lineOf(WIP, "the coffee bar is opne")}:5`);
  expect(output).toMatch(/Did you mean:\s+- Given the coffee bar is open/);
  expect(output).toContain(`Undefined step at ${WIP}:${lineOf(WIP, "I order 1 mocha")}:5`);
  expect(output).toContain(`Ambiguous step at ${WIP}:${lineOf(WIP, "I leave a 2 EUR tip")}:5`);
  // Under Vitest each candidate points at the step file that registered it.
  expect(output).toMatch(/When I leave a \{int\} EUR tip \([^)]*src[\\/]steps[\\/]tips\.steps\.ts:\d+\)/);
  expect(output).toMatch(
    /When I leave a \{float\} EUR tip \([^)]*src[\\/]steps[\\/]legacy-tips\.steps\.ts:\d+\)/
  );
}

describe("autometa run with the Vitest runner", () => {
  it("applies test.tagFilter from config inside Vitest: autometa run", async () => {
    const run = await autometa(["run"]);

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(DEFAULT_SELECTION);
  });

  it("forwards --tags to Vitest: autometa run --tags @smoke", async () => {
    const run = await autometa(["run", "--tags", "@smoke"]);

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(SMOKE);
  });

  it("--tags replaces an AUTOMETA_TAGS already set in the shell", async () => {
    const run = await autometa(["run", "--tags", "@loyalty"], { env: { AUTOMETA_TAGS: "@payments" } });

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(LOYALTY);
  });

  it("honours CUCUMBER_FILTER_TAGS: CUCUMBER_FILTER_TAGS=@payments autometa run", async () => {
    const run = await autometa(["run"], { env: { CUCUMBER_FILTER_TAGS: "@payments" } });

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(PAYMENTS);
  });

  it("passes -e to Vitest, so the profile applies there: autometa run -e smoke", async () => {
    const run = await autometa(["run", "-e", "smoke"]);

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(SMOKE);
  });

  it("--environment is the long form, and --tags still wins over the profile's filter", async () => {
    const run = await autometa(["run", "--environment", "smoke", "--tags", "@loyalty"]);

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(LOYALTY);
  });

  it("-e wins over AUTOMETA_ENVIRONMENT already set in the shell", async () => {
    const run = await autometa(["run", "-e", "payments"], { env: { AUTOMETA_ENVIRONMENT: "smoke" } });

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(PAYMENTS);
  });

  it("running Vitest yourself: AUTOMETA_ENVIRONMENT=smoke vitest run", async () => {
    const run = await vitestRun([], { env: { AUTOMETA_ENVIRONMENT: "smoke" } });

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(SMOKE);
  });

  it("dry run exits 0 and runs no handler or hook: autometa run --dry-run", async () => {
    const run = await autometa(["run", "--dry-run"]);

    expect(run.exitCode, run.output).toBe(0);
    expect(executedWork(run)).toEqual([]);
  });

  it("dry run reports undefined and ambiguous steps: autometa run --dry-run --tags @wip", async () => {
    const run = await autometa(["run", "--dry-run", "--tags", "@wip"]);

    expect(run.exitCode, run.output).not.toBe(0);
    expectWipDiagnostics(run.output);
    expect(executedWork(run)).toEqual([]);
  });
});

describe("running Vitest directly with the environment variables", () => {
  it("AUTOMETA_TAGS=@smoke vitest run", async () => {
    const run = await vitestRun([], { env: { AUTOMETA_TAGS: "@smoke" } });

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(SMOKE);
  });

  it("AUTOMETA_DRY_RUN=1 AUTOMETA_TAGS=@wip vitest run", async () => {
    const run = await vitestRun([], { env: { AUTOMETA_DRY_RUN: "1", AUTOMETA_TAGS: "@wip" } });

    expect(run.exitCode, run.output).not.toBe(0);
    expectWipDiagnostics(run.output);
    expect(executedWork(run)).toEqual([]);
  });
});
