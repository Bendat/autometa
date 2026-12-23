/* eslint-disable turbo/no-undeclared-env-vars -- the test sets the variables it hands to the process it starts */
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { describe, expect, it } from "vitest";

/**
 * An async assertion a hook does not await fails that hook, as it does a step (AM5001). The fixture in ./unawaited-hooks is
 * a project of its own with one scenario; FORGETFUL_HOOK picks the kind of hook that forgets. The check would fail, and it
 * settles after the hook has returned: before the hook had a scope, the scenario passed and the standalone process died
 * after its summary with an uncaught error. Each kind is run on its own, so one failure cannot stand in for another.
 */

const here = dirname(fileURLToPath(import.meta.url));
const fixture = join(here, "unawaited-hooks");
const modules = join(here, "..", "node_modules");

const run = (hook: string, args: readonly string[]): { readonly exitCode: number; readonly output: string } => {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!/^(VITEST|AUTOMETA_|CUCUMBER_FILTER_TAGS|NODE_OPTIONS)/u.test(key)) env[key] = value;
  }
  env.FORGETFUL_HOOK = hook;
  env.FORCE_COLOR = "0";
  env.NO_COLOR = "1";
  const result = spawnSync(process.execPath, args, { cwd: fixture, env, encoding: "utf8" });
  return { exitCode: result.status ?? -1, output: stripVTControlCharacters(`${result.stdout}${result.stderr}`) };
};

const standalone = [join(modules, "@autometa", "autometa", "dist", "bin.cjs"), "run", "--standalone", "--no-preflight"];
const vitest = [join(modules, "vitest", "vitest.mjs"), "run", "--config", "vitest.config.ts"];

const FORGOTTEN = "AM5001: un-awaited assertion 'resolves.toBe' at suite.ts:";
const ADVICE = "add `await` before it (or return it from the hook)";
// A frame of a stack Node printed itself: the report words its own, and hides the frames inside Autometa.
const RAW_FRAME = /^\s+at /m;

describe("an un-awaited assertion in a hook, standalone", () => {
  it.each(["Before", "BeforeStep", "AfterStep", "After"])("fails the scenario and names the %s hook", (hook) => {
    const { exitCode, output } = run(hook, standalone);

    expect(output).toContain(`✗ ${hook}: check the order`);
    expect(output).toContain(FORGOTTEN);
    expect(output).toContain(ADVICE);
    expect(output).toContain("Failed: 1");
    expect(output).not.toMatch(RAW_FRAME);
    expect(exitCode).toBe(1);
  });

  it.each(["BeforeRun", "BeforeAll", "BeforeFeature"])("fails the scenario that a %s hook was setting up", (hook) => {
    const { exitCode, output } = run(hook, standalone);

    expect(output).toContain(FORGOTTEN);
    expect(output).toContain(ADVICE);
    expect(output).toContain("Failed: 1");
    expect(output).not.toMatch(RAW_FRAME);
    expect(exitCode).toBe(1);
  });

  it.each(["AfterFeature", "AfterAll", "AfterRun"])("fails the run and names the %s hook", (hook) => {
    const { exitCode, output } = run(hook, standalone);

    // The scenario had passed by then, and keeps its result.
    expect(output).toContain("Passed: 1");
    expect(output).toContain(`✗ ${hook} "check the order"`);
    expect(output).toContain(FORGOTTEN);
    expect(output).not.toMatch(RAW_FRAME);
    expect(exitCode).toBe(1);
  });
});

describe("an un-awaited assertion in a hook, on Vitest", () => {
  // BeforeRun and AfterRun hooks do not load there (AM2534): no process of Vitest's is the whole run.
  it.each(["BeforeAll", "BeforeFeature", "Before", "BeforeStep", "AfterStep", "After", "AfterFeature", "AfterAll"])(
    "fails the run from a %s hook",
    (hook) => {
      const { exitCode, output } = run(hook, vitest);

      expect(output).toContain(FORGOTTEN);
      expect(output).toContain(ADVICE);
      expect(output).not.toContain("Unhandled");
      expect(exitCode).toBe(1);
    }
  );
});
