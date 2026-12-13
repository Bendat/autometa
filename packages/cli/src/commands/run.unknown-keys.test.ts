import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { defineConfig } from "@autometa/config";
import { ProjectError } from "@autometa/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const loadExecutorConfigMock = vi.hoisted(() => vi.fn());
const orchestrateMock = vi.hoisted(() => vi.fn());

vi.mock("../loaders/config", () => ({
  loadExecutorConfig: loadExecutorConfigMock,
}));

vi.mock("../orchestrator", () => ({
  orchestrate: orchestrateMock,
  isNativeRunnerAvailable: () => true,
}));

vi.mock("../runtime/cli-runtime", () => ({
  createCliRuntime: () => ({ runtime: {}, execute: vi.fn() }),
}));

import { runFeatures } from "./run";

const base = {
  runner: "vitest" as const,
  roots: { features: ["features"], steps: ["steps"] },
};

describe("runFeatures unknown config keys (AM1004)", () => {
  let cwd: string;
  let warnings: string[];

  const load = (extra: Record<string, unknown>) => {
    const config = defineConfig({ default: { ...base, ...extra } } as never);
    loadExecutorConfigMock.mockResolvedValue({
      filePath: join(cwd, "autometa.config.ts"),
      config,
      resolved: { environment: "default", config: config.resolve().config },
    });
  };

  beforeEach(() => {
    vi.resetAllMocks();
    cwd = realpathSync(mkdtempSync(join(tmpdir(), "autometa-cli-keys-")));
    orchestrateMock.mockResolvedValue({ success: true, exitCode: 0, runner: "vitest" });
    warnings = [];
    vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
      warnings.push(args.map(String).join(" "));
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(cwd, { recursive: true, force: true });
  });

  it("runs silently when every key is known", async () => {
    load({});
    await runFeatures({ cwd });
    expect(warnings).toEqual([]);
    expect(orchestrateMock).toHaveBeenCalledTimes(1);
  });

  it("stops with an AM1004 error and a hint for a likely misspelling", async () => {
    load({ modules: { stepScopping: "scoped" } });
    const failure = await runFeatures({ cwd }).catch((error: unknown) => error);

    expect(ProjectError.isProjectError(failure)).toBe(true);
    const error = failure as ProjectError;
    expect(error.code).toBe("AM1004");
    expect(error.exitCode).toBe(2);
    expect(error.message).toBe(
      'AM1004 error: Unknown config key "default.modules.stepScopping". Did you mean "default.modules.stepScoping"?'
    );
    expect(orchestrateMock).not.toHaveBeenCalled();
  });

  it("warns and keeps going for an unknown key with no close match", async () => {
    load({ experimental: true });
    await runFeatures({ cwd });

    expect(warnings).toEqual(['AM1004 warning: Unknown config key "default.experimental" is ignored.']);
    expect(orchestrateMock).toHaveBeenCalledTimes(1);
  });

  it("warns that reporting.hierarchical is gone, with the terminal report in its place", async () => {
    load({ reporting: { hierarchical: { bufferOutput: false } } });
    await runFeatures({ cwd });

    expect(warnings).toEqual(['AM1004 warning: Unknown config key "default.reporting.hierarchical" is ignored.']);
    expect(orchestrateMock).toHaveBeenCalledTimes(1);
  });

  it("makes that unknown key an error under strict", async () => {
    load({ experimental: true });
    const failure = await runFeatures({ cwd, strict: true }).catch((error: unknown) => error);

    expect((failure as ProjectError).message).toBe(
      'AM1004 error: Unknown config key "default.experimental" (--strict makes unknown keys errors).'
    );
    expect(warnings).toEqual([]);
    expect(orchestrateMock).not.toHaveBeenCalled();
  });

  it("reports every error together and prints the warnings first", async () => {
    load({ experimental: true, reportting: {}, loging: {} });
    const failure = await runFeatures({ cwd }).catch((error: unknown) => error);

    expect(warnings).toHaveLength(1);
    expect((failure as ProjectError).diagnostics.map((entry) => entry.key)).toEqual([
      "default.reportting",
      "default.loging",
    ]);
  });
});
