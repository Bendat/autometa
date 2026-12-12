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
    expect(errors).toEqual(["AM1001 error: Config file not found at \"/x/nope.ts\".", "See https://bendat.github.io/autometa/docs/reference/error-codes#am1001"]);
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
      "See https://bendat.github.io/autometa/docs/reference/error-codes#am1004",
    ]);
  });

  it("exits 2 and prints AM1005 without a stack for an environment the config does not define", async () => {
    const config = defineConfig({
      default: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] } },
    } as never);
    loadExecutorConfigMock.mockImplementation(async () => {
      // The real error from Config.resolve, as the loader raises it for `-e staging`.
      config.resolve({ environment: "staging" });
      throw new Error("unreachable");
    });
    await run("-e", "staging");
    expect(process.exitCode).toBe(2);
    expect(errors).toEqual([
      'AM1005 error: Unknown environment "staging". Defined environments: default.',
      "See https://bendat.github.io/autometa/docs/reference/error-codes#am1005",
    ]);
  });

  it("exits 1 and prints the stack for any other error", async () => {
    loadExecutorConfigMock.mockRejectedValue(new Error("boom"));
    await run();
    expect(process.exitCode).toBe(1);
    expect(errors[0]).toContain("boom");
  });

  const resolvedWith = (tagFilter: string) => {
    // The config schema only checks that a tag filter starts with "@" or "not @", so a filter set
    // here (as --tags or AUTOMETA_TAGS would) can still fail to parse.
    const config = defineConfig({
      default: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] } },
    } as never);
    const base = config.resolve().config;
    return {
      filePath: "/x/autometa.config.ts",
      config,
      resolved: { environment: "default", config: { ...base, test: { ...(base.test ?? {}), tagFilter } } },
    };
  };

  it("exits 2 for an invalid --tags expression (AM1206) without a stack", async () => {
    loadExecutorConfigMock.mockResolvedValue(resolvedWith("@a and"));
    await run("--tags", "@a and");
    expect(process.exitCode).toBe(2);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain('AM1206 error: Invalid tag expression "@a and" (from --tags)');
    expect(errors[1]).toBe("See https://bendat.github.io/autometa/docs/reference/error-codes#am1206");
    expect(errors[0]).not.toContain("at ");
  });

  it("names the config as the source when the expression came from test.tagFilter", async () => {
    delete process.env.AUTOMETA_TAGS;
    delete process.env.CUCUMBER_FILTER_TAGS;
    loadExecutorConfigMock.mockResolvedValue(resolvedWith("@a and"));
    await run();
    expect(process.exitCode).toBe(2);
    expect(errors[0]).toContain("(from test.tagFilter in the config)");
  });

  it("exits 3 for a config file that threw while loading (AM1002), with the cause's stack", async () => {
    const cause = new Error("ORDERS_API_URL is not set");
    loadExecutorConfigMock.mockRejectedValue(
      new ProjectError(
        [
          {
            code: "AM1002",
            severity: "error",
            message: 'The config file "/x/autometa.config.ts" threw while loading: ORDERS_API_URL is not set',
            configPath: "/x/autometa.config.ts",
          },
        ],
        { cause }
      )
    );
    await run();
    expect(process.exitCode).toBe(3);
    expect(errors[0]).toContain('AM1002 error: The config file "/x/autometa.config.ts" threw while loading');
    expect(errors[0]).toContain("Error: ORDERS_API_URL is not set\n    at ");
  });

  it("a load failure carries AM1109, exit code 3 and names the files, even for a thrown string", async () => {
    const { StepLoadError } = await import("./run");
    const error = new StepLoadError("boom", ["steps/a.ts", "steps/b.ts"]);
    expect(error.code).toBe("AM1109");
    expect(error.exitCode).toBe(3);
    expect(error.message).toBe(
      'AM1109: A step or support file failed to load while loading "steps/a.ts", "steps/b.ts": boom'
    );
  });
});
