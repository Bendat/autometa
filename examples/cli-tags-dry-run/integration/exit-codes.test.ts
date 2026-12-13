/**
 * Playbook: exit codes and diagnostics for mistakes the CLI can name.
 *
 * - An invalid tag expression is AM1206 and exits 2, from `--tags`, `AUTOMETA_TAGS` or the config.
 * - A usage error (an unknown option) exits 2.
 * - A step or support file that throws while loading exits 3 (standalone runtime).
 * - A config file that throws while loading is AM1002 and exits 3 (any runner).
 * - A config that fails schema validation keeps exit 1, also from an ES module config.
 * - Failed scenarios exit 1; a native runner's own exit code passes through.
 */
import { describe, expect, it } from "vitest";

import { autometa, vitestRun } from "./support/autometa-cli";

describe("exit codes", () => {
  it('autometa run --tags "@a and" exits 2 with AM1206, standalone', async () => {
    const run = await autometa(["run", "--standalone", "--tags", "@a and"]);

    expect(run.exitCode, run.output).toBe(2);
    expect(run.output).toContain('AM1206 error: Invalid tag expression "@a and" (from --tags)');
    expect(run.output).toContain("missing an operand");
    expect(run.output).not.toContain("empty stack\n    at");
  });

  it("exits 2 with AM1206 before the Vitest runner starts", async () => {
    const run = await autometa(["run", "--tags", "not"]);

    expect(run.exitCode, run.output).toBe(2);
    expect(run.output).toContain('"not"');
    expect(run.output).not.toContain("RUN ");
  });

  it("names AUTOMETA_TAGS when the variable holds the bad expression", async () => {
    const run = await autometa(["run", "--standalone"], { env: { AUTOMETA_TAGS: "@a @b" } });

    expect(run.exitCode, run.output).toBe(2);
    expect(run.output).toContain('Invalid tag expression "@a @b" (from AUTOMETA_TAGS)');
  });

  it("the Vitest plugin reports the same coded message when Vitest is run directly", async () => {
    const run = await vitestRun([], { env: { AUTOMETA_TAGS: "@a and" } });

    expect(run.exitCode, run.output).not.toBe(0);
    // Vitest prints the thrown error's own message, `AM1206: text`; `AM1206 error:` is the CLI's line.
    expect(run.output).toContain('AM1206: Invalid tag expression "@a and" (from AUTOMETA_TAGS)');
  });

  it("exits 2 for an unknown option", async () => {
    const run = await autometa(["run", "--standalone", "--no-such-option"]);

    expect(run.exitCode, run.output).toBe(2);
    expect(run.output).toContain("unknown option");
  });

  it("exits 3 when a step or support file throws while loading", async () => {
    const run = await autometa(["run", "--standalone", "-c", "configs/autometa.load-error.config.ts"]);

    expect(run.exitCode, run.output).toBe(3);
    // The preflight stops the run before it starts and names the file.
    expect(run.output).toContain("AM1109  A project file threw while Autometa was loading it");
    expect(run.output).toContain("The run did not start (exit code 3).");
    expect(run.output).toContain("support file failed to load");
  });

  it("exits 3 with the runtime's own AM1109 when the preflight is skipped", async () => {
    const run = await autometa(["run", "--standalone", "--no-preflight", "-c", "configs/autometa.load-error.config.ts"]);

    expect(run.exitCode, run.output).toBe(3);
    expect(run.output).toContain("AM1109 error: A step or support file failed to load");
    expect(run.output).toContain("support file failed to load");
  });

  it("exits 3 with AM1002, naming the file, when the config file itself throws", async () => {
    const run = await autometa(["run", "--standalone", "-c", "configs/autometa.throws.config.ts"]);

    expect(run.exitCode, run.output).toBe(3);
    expect(run.output).toContain("AM1002 error: The config file");
    expect(run.output).toContain("autometa.throws.config.ts");
    expect(run.output).toContain("threw while loading: ORDERS_API_URL is not set");
  });

  it("keeps exit 1 and the schema error for a config that fails validation", async () => {
    const run = await autometa(["run", "--standalone", "-c", "configs/autometa.invalid.config.ts"]);

    expect(run.exitCode, run.output).toBe(1);
    expect(run.output).not.toContain("AM1002");
    expect(run.output).toContain("ZodError");
  });

  it("keeps exit 1 for a validation error that an ES module config raises, built by another copy of the errors package", async () => {
    const run = await autometa(["run", "--standalone", "-c", "configs/autometa.esm-invalid.config.mjs"]);

    expect(run.exitCode, run.output).toBe(1);
    expect(run.output).not.toContain("AM1002");
    expect(run.output).toContain("Environment name must be a non-empty string");
  });
});
