import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExecutorConfig } from "@autometa/config";

const spawnMock = vi.hoisted(() => vi.fn());

vi.mock("node:child_process", () => ({
  spawn: spawnMock,
}));

vi.mock("../utils/glob", () => ({
  expandFilePatterns: vi.fn(async (patterns: readonly string[]) => [...patterns]),
}));

import { buildRunnerEnv, orchestrate } from "./index";

function mockSpawnExit(code = 0): void {
  spawnMock.mockImplementation(() => ({
    on(event: string, handler: (value?: unknown) => void) {
      if (event === "close") {
        queueMicrotask(() => handler(code));
      }
    },
  }));
}

function config(runner: ExecutorConfig["runner"]): ExecutorConfig {
  return { runner, roots: { features: ["features"], steps: ["steps"] } } as ExecutorConfig;
}

describe("buildRunnerEnv", () => {
  it("returns an empty object when nothing is requested", () => {
    expect(buildRunnerEnv({})).toEqual({});
    expect(buildRunnerEnv({ dryRun: false, tags: "  " })).toEqual({});
  });

  it("sets AUTOMETA_DRY_RUN and AUTOMETA_TAGS", () => {
    expect(buildRunnerEnv({ dryRun: true, tags: " @smoke and not @slow " })).toEqual({
      AUTOMETA_DRY_RUN: "1",
      AUTOMETA_TAGS: "@smoke and not @slow",
    });
  });
});

describe("buildRunnerEnv environment", () => {
  it("sets AUTOMETA_ENVIRONMENT from the selected environment", () => {
    expect(buildRunnerEnv({ environment: " ci " })).toEqual({ AUTOMETA_ENVIRONMENT: "ci" });
    expect(buildRunnerEnv({ environment: "  " })).toEqual({});
  });
});

describe("orchestrate", () => {
  beforeEach(() => {
    spawnMock.mockReset();
    mockSpawnExit(0);
  });

  const spawnEnv = (): NodeJS.ProcessEnv => spawnMock.mock.calls[0]?.[2]?.env;
  const spawnArgs = (): string[] => spawnMock.mock.calls[0]?.[1];

  for (const runner of ["vitest", "jest", "playwright"] as const) {
    it(`propagates tags and dry run to ${runner} through the environment`, async () => {
      const result = await orchestrate({
        cwd: "/nonexistent-project",
        config: config(runner),
        patterns: ["features/a.feature"],
        dryRun: true,
        tags: "@smoke",
        groups: undefined,
        modules: undefined,
      });

      expect(result.runner).toBe(runner);
      expect(spawnEnv().AUTOMETA_TAGS).toBe("@smoke");
      expect(spawnEnv().AUTOMETA_DRY_RUN).toBe("1");
      // Scenarios are resolved by the executor, so the runner must actually run the files
      // (no list-only flags that would skip step resolution).
      expect(spawnArgs()).not.toContain("--listTests");
      expect(spawnArgs()).not.toContain("--list");
      expect(spawnArgs()).not.toContain("--passWithNoTests");
    });
  }

  for (const runner of ["vitest", "jest", "playwright"] as const) {
    it(`propagates the selected environment to ${runner} through the environment`, async () => {
      await orchestrate({
        cwd: "/nonexistent-project",
        config: config(runner),
        patterns: ["features/a.feature"],
        environment: " ci ",
        groups: undefined,
        modules: undefined,
      });

      expect(spawnEnv().AUTOMETA_ENVIRONMENT).toBe("ci");
    });
  }

  it("does not set the overrides when they are not requested", async () => {
    await orchestrate({
      cwd: "/nonexistent-project",
      config: config("vitest"),
      patterns: ["features/a.feature"],
      groups: undefined,
      modules: undefined,
    });

    expect(spawnEnv().AUTOMETA_DRY_RUN).toBe(process.env.AUTOMETA_DRY_RUN);
    expect(spawnEnv().AUTOMETA_TAGS).toBe(process.env.AUTOMETA_TAGS);
    expect(spawnEnv().AUTOMETA_ENVIRONMENT).toBe(process.env.AUTOMETA_ENVIRONMENT);
  });
});
