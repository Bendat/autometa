import { defineConfig } from "@autometa/config";
import { ProjectError } from "@autometa/project";
import { Command } from "commander";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const loadExecutorConfigMock = vi.hoisted(() => vi.fn());

vi.mock("../loaders/config", () => ({
  loadExecutorConfig: loadExecutorConfigMock,
}));

import { registerRunCommand } from "./run";

describe("autometa run exit codes", () => {
  const savedExitCode = process.exitCode;
  let errors: string[];

  beforeEach(() => {
    errors = [];
    process.exitCode = undefined;
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(" "));
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.exitCode = savedExitCode;
  });

  const run = async (...args: string[]) => {
    const program = new Command().exitOverride();
    registerRunCommand(program);
    await program.parseAsync(["node", "autometa", "run", ...args]);
  };

  it("exits 2 and prints the diagnostic without a stack for a config error", async () => {
    loadExecutorConfigMock.mockRejectedValue(
      new ProjectError([
        { code: "AM1001", severity: "error", message: "Config file not found at \"/x/nope.ts\"." },
      ])
    );
    await run("-c", "nope.ts");
    expect(process.exitCode).toBe(2);
    expect(errors).toEqual(["AM1001 error: Config file not found at \"/x/nope.ts\"."]);
  });

  it("exits 2 for an unknown config key under --strict", async () => {
    const config = defineConfig({
      default: {
        runner: "vitest",
        roots: { features: ["features"], steps: ["steps"] },
        experimental: true,
      },
    } as never);
    loadExecutorConfigMock.mockResolvedValue({
      filePath: "/x/autometa.config.ts",
      config,
      resolved: { environment: "default", config: config.resolve().config },
    });
    await run("--strict");
    expect(process.exitCode).toBe(2);
    expect(errors).toEqual([
      'AM1004 error: Unknown config key "default.experimental" (--strict makes unknown keys errors).',
    ]);
  });

  it("exits 1 and prints the stack for any other error", async () => {
    loadExecutorConfigMock.mockRejectedValue(new Error("boom"));
    await run();
    expect(process.exitCode).toBe(1);
    expect(errors[0]).toContain("boom");
  });
});
