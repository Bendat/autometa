import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { autometa } from "../index";

type ConfigHook = (config: { esbuild?: unknown }) => unknown;

const configure = (): void => {
  (autometa() as unknown as { config: ConfigHook }).config({});
};

/**
 * Vitest starts its workers from the process that loads the plugin, so the plugin gives that process a run id: every test
 * file's worker then reads the same `run.id` (U1), where a worker with none would make one of its own.
 */
describe("the vitest plugin and the run's id", () => {
  let saved: string | undefined;

  beforeEach(() => {
    saved = process.env["AUTOMETA_RUN_ID"];
    delete process.env["AUTOMETA_RUN_ID"];
  });

  afterEach(() => {
    if (saved === undefined) {
      delete process.env["AUTOMETA_RUN_ID"];
    } else {
      process.env["AUTOMETA_RUN_ID"] = saved;
    }
  });

  it("puts a run id in the environment its workers inherit", () => {
    configure();
    expect(process.env["AUTOMETA_RUN_ID"]).toMatch(/^[0-9a-z]{13}$/u);
  });

  it("keeps the id a command (autometa run) already gave it, and gives every project of a workspace the same one", () => {
    process.env["AUTOMETA_RUN_ID"] = "fromthecli123";
    configure();
    configure();
    expect(process.env["AUTOMETA_RUN_ID"]).toBe("fromthecli123");
    delete process.env["AUTOMETA_RUN_ID"];
    configure();
    const made = process.env["AUTOMETA_RUN_ID"];
    configure();
    expect(process.env["AUTOMETA_RUN_ID"]).toBe(made);
  });
});
