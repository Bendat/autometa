/**
 * Playbook: finding the config and the project root.
 *
 * The project root is the folder holding the config file. `autometa run` finds the config with
 * `-c/--config`, then AUTOMETA_CONFIG, then an upward search from the working folder, and resolves
 * the config's relative paths against the config's folder, wherever it was started from.
 *
 * Also covers unknown config keys (AM1004) and the exit code for config errors (2).
 */
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { EXAMPLE_ROOT, autometa } from "./support/autometa-cli";
import { DEFAULT_SELECTION, SMOKE } from "./support/scenarios";

describe("config discovery and the project root", () => {
  it("finds the config in a parent folder: autometa run --standalone from sub/", async () => {
    const run = await autometa(["run", "--standalone"], { cwd: "sub" });

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(DEFAULT_SELECTION);
  });

  it("warns once with AM1006 when a config path also exists under the working folder", async () => {
    const run = await autometa(["run", "--standalone"], { cwd: "sub" });

    const warnings = run.output.split("\n").filter((line) => line.includes("AM1006"));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('roots.features entry "features"');
    expect(warnings[0]).toContain(`"${join(EXAMPLE_ROOT, "sub", "features")}"`);
    expect(warnings[0]).toContain(`"${join(EXAMPLE_ROOT, "features")}"`);
  });

  it("does not print AM1006 when run from the project root", async () => {
    const run = await autometa(["run", "--standalone"]);

    expect(run.output).not.toContain("AM1006");
  });

  it("uses the config named by -c, and its folder as the project root", async () => {
    const run = await autometa(["run", "--standalone", "-c", "configs/autometa.smoke.config.ts"]);

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(SMOKE);
  });

  it("uses the config named by AUTOMETA_CONFIG when there is no -c", async () => {
    const run = await autometa(["run", "--standalone"], {
      env: { AUTOMETA_CONFIG: "configs/autometa.smoke.config.ts" },
    });

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(SMOKE);
  });

  it("passes -c on to the Vitest runner: autometa run -c configs/autometa.smoke.config.ts", async () => {
    const run = await autometa(["run", "-c", "configs/autometa.smoke.config.ts"]);

    expect(run.exitCode, run.output).toBe(0);
    expect(run.scenarios).toEqual(SMOKE);
  });

  it("fails with AM1001 and exit code 2 when -c names a missing file", async () => {
    const run = await autometa(["run", "--standalone", "-c", "configs/missing.config.ts"]);

    expect(run.exitCode, run.output).toBe(2);
    expect(run.output).toContain("AM1001 error: Config file not found at");
    expect(run.output).toContain(join("configs", "missing.config.ts"));
    expect(run.scenarios).toEqual([]);
  });
});

describe("unknown config keys (AM1004)", () => {
  it("stops a misspelt key with a did-you-mean hint and exit code 2", async () => {
    const run = await autometa(["run", "--standalone", "-c", "configs/autometa.typo.config.ts"]);

    expect(run.exitCode, run.output).toBe(2);
    expect(run.output).toContain(
      'AM1004 error: Unknown config key "default.loging". Did you mean "default.logging"?'
    );
    expect(run.scenarios).toEqual([]);
  });

  it("warns about an unknown key with no close match and runs on", async () => {
    const run = await autometa(["run", "--standalone", "-c", "configs/autometa.unknown.config.ts"]);

    expect(run.exitCode, run.output).toBe(0);
    expect(run.output).toContain('AM1004 warning: Unknown config key "default.experimental" is ignored.');
    expect(run.scenarios).toEqual(DEFAULT_SELECTION);
  });

  it("makes that key an error with --strict", async () => {
    const run = await autometa(["run", "--standalone", "--strict", "-c", "configs/autometa.unknown.config.ts"]);

    expect(run.exitCode, run.output).toBe(2);
    expect(run.output).toContain(
      'AM1004 error: Unknown config key "default.experimental" (--strict makes unknown keys errors).'
    );
    expect(run.scenarios).toEqual([]);
  });
});
