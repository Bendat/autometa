import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ExecutorConfig } from "@autometa/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LoadedExecutorConfig } from "../loaders/config";

const loadExecutorConfigMock = vi.hoisted(() => vi.fn());
const expandFilePatternsMock = vi.hoisted(() => vi.fn());
const orchestrateMock = vi.hoisted(() => vi.fn());

vi.mock("../loaders/config", () => ({
  loadExecutorConfig: loadExecutorConfigMock,
}));

vi.mock("../utils/glob", () => ({
  expandFilePatterns: expandFilePatternsMock,
}));

vi.mock("../orchestrator", () => ({
  orchestrate: orchestrateMock,
  isNativeRunnerAvailable: () => true,
}));

vi.mock("../runtime/cli-runtime", () => ({
  createCliRuntime: () => ({ runtime: {}, execute: vi.fn() }),
}));

import { runFeatures } from "./run";

describe("runFeatures project root", () => {
  let base: string;
  let projectRoot: string;
  let subfolder: string;
  let warnings: string[];

  const load = (config: ExecutorConfig, filePath = join(projectRoot, "autometa.config.ts")) => {
    loadExecutorConfigMock.mockResolvedValue({
      filePath,
      config: {} as never,
      resolved: { environment: "default", config },
    } satisfies LoadedExecutorConfig);
  };

  const config = (overrides: Partial<ExecutorConfig> = {}): ExecutorConfig => ({
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps"] },
    ...overrides,
  });

  beforeEach(() => {
    vi.resetAllMocks();
    base = realpathSync(mkdtempSync(join(tmpdir(), "autometa-cli-root-")));
    projectRoot = join(base, "repo");
    subfolder = join(projectRoot, "app");
    mkdirSync(subfolder, { recursive: true });
    expandFilePatternsMock.mockResolvedValue([]);
    orchestrateMock.mockResolvedValue({ success: true, exitCode: 0, runner: "vitest" });
    warnings = [];
    vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
      warnings.push(args.map(String).join(" "));
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(base, { recursive: true, force: true });
  });

  it("resolves config feature roots against the config's folder, not the working folder", async () => {
    load(config());
    await expect(runFeatures({ cwd: subfolder, mode: "standalone", preflight: false })).rejects.toThrow(
      "No feature files found"
    );
    expect(expandFilePatternsMock.mock.calls[0]?.[1]).toBe(projectRoot);
  });

  it("resolves patterns typed on the command line against the working folder", async () => {
    load(config());
    await expect(
      runFeatures({ cwd: subfolder, mode: "standalone", preflight: false, patterns: ["local/*.feature"] })
    ).rejects.toThrow("No feature files found");
    expect(expandFilePatternsMock.mock.calls[0]?.[0]).toEqual(["local/*.feature"]);
    expect(expandFilePatternsMock.mock.calls[0]?.[1]).toBe(subfolder);
  });

  it("uses the folder of a config chosen with -c as the project root", async () => {
    const otherRoot = join(base, "elsewhere");
    mkdirSync(otherRoot);
    load(config(), join(otherRoot, "autometa.ci.config.ts"));
    await expect(
      runFeatures({ cwd: subfolder, mode: "standalone", preflight: false, configPath: "../../elsewhere/autometa.ci.config.ts" })
    ).rejects.toThrow("No feature files found");
    expect(expandFilePatternsMock.mock.calls[0]?.[1]).toBe(otherRoot);
  });

  it("hands the project root and config file to the native runner orchestrator", async () => {
    load(config());
    await runFeatures({ cwd: subfolder });
    expect(orchestrateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        cwd: subfolder,
        projectRoot,
        configPath: join(projectRoot, "autometa.config.ts"),
      })
    );
  });

  it("warns once with AM1006 when a path exists under the working folder but the root moved", async () => {
    mkdirSync(join(subfolder, "features"));
    mkdirSync(join(subfolder, "steps"));
    load(config());
    await runFeatures({ cwd: subfolder });

    const am1006 = warnings.filter((line) => line.includes("AM1006"));
    expect(am1006).toHaveLength(1);
    expect(am1006[0]).toContain("AM1006 warning:");
    expect(am1006[0]).toContain('"features"');
    expect(am1006[0]).toContain(join(subfolder, "features"));
    expect(am1006[0]).toContain(join(projectRoot, "features"));
    expect(am1006[0]).toContain("1 other path changed the same way");
  });

  it("does not warn when the working folder is the project root", async () => {
    mkdirSync(join(projectRoot, "features"));
    load(config());
    await runFeatures({ cwd: projectRoot });
    expect(warnings.filter((line) => line.includes("AM1006"))).toHaveLength(0);
  });

  it("does not warn when nothing exists at the old location", async () => {
    load(config());
    await runFeatures({ cwd: subfolder });
    expect(warnings.filter((line) => line.includes("AM1006"))).toHaveLength(0);
  });
});
