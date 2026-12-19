import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExecutorConfig } from "@autometa/config";
import { clearRunIdentity, setRunIdentity } from "@autometa/env";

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

describe("buildRunnerEnv noExclude", () => {
  it("sets AUTOMETA_NO_EXCLUDE for --no-exclude, so every host leaves test.exclude out", () => {
    expect(buildRunnerEnv({ noExclude: true })).toEqual({ AUTOMETA_NO_EXCLUDE: "1" });
    expect(buildRunnerEnv({ noExclude: false })).toEqual({});
    expect(buildRunnerEnv({})).toEqual({});
  });
});

describe("buildRunnerEnv strict", () => {
  it("sets AUTOMETA_STRICT for --strict, so a worker fails a quarantined scenario that passes (AM7005)", () => {
    expect(buildRunnerEnv({ strict: true })).toEqual({ AUTOMETA_STRICT: "1" });
    expect(buildRunnerEnv({ strict: false })).toEqual({});
  });
});

describe("buildRunnerEnv environment", () => {
  it("sets AUTOMETA_ENVIRONMENT from the selected environment", () => {
    expect(buildRunnerEnv({ environment: " ci " })).toEqual({ AUTOMETA_ENVIRONMENT: "ci" });
    expect(buildRunnerEnv({ environment: "  " })).toEqual({});
  });
});

describe("buildRunnerEnv configPath", () => {
  it("sets AUTOMETA_CONFIG to an absolute path", () => {
    expect(buildRunnerEnv({ configPath: "/repo/app/autometa.config.ts" })).toEqual({
      AUTOMETA_CONFIG: resolve("/repo/app/autometa.config.ts"),
    });
    expect(buildRunnerEnv({ configPath: "autometa.config.ts" }).AUTOMETA_CONFIG).toBe(
      resolve("autometa.config.ts")
    );
  });

  it("sets nothing for a blank config path", () => {
    expect(buildRunnerEnv({ configPath: "  " })).toEqual({});
  });
});

describe("buildRunnerEnv manifestPath", () => {
  it("sets AUTOMETA_MANIFEST to an absolute path", () => {
    expect(buildRunnerEnv({ manifestPath: "/repo/.cache/manifests/abc.json" })).toEqual({
      AUTOMETA_MANIFEST: resolve("/repo/.cache/manifests/abc.json"),
    });
  });

  it("sets nothing for a blank manifest path", () => {
    expect(buildRunnerEnv({ manifestPath: "  " })).toEqual({});
  });
});

describe("buildRunnerEnv features", () => {
  it("sets AUTOMETA_FEATURES to the file that lists the selected feature files", () => {
    expect(buildRunnerEnv({ featuresFile: "/tmp/autometa-features-x/features.json" })).toEqual({
      AUTOMETA_FEATURES: "/tmp/autometa-features-x/features.json",
    });
  });

  it("sets nothing when no selection is made", () => {
    expect(buildRunnerEnv({})).toEqual({});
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
    it(`propagates --no-exclude to ${runner} as AUTOMETA_NO_EXCLUDE`, async () => {
      await orchestrate({
        cwd: "/nonexistent-project",
        config: config(runner),
        patterns: ["features/a.feature"],
        noExclude: true,
        groups: undefined,
        modules: undefined,
      });

      expect(spawnEnv().AUTOMETA_NO_EXCLUDE).toBe("1");
    });
  }

  for (const runner of ["vitest", "jest", "playwright"] as const) {
    it(`gives ${runner} the run's id as AUTOMETA_RUN_ID, so every worker of the host names the run the same way`, async () => {
      setRunIdentity({ id: "run0orch0001", worker: 0 });
      try {
        await orchestrate({
          cwd: "/nonexistent-project",
          config: config(runner),
          patterns: ["features/a.feature"],
          groups: undefined,
          modules: undefined,
        });
        expect(spawnEnv().AUTOMETA_RUN_ID).toBe("run0orch0001");
      } finally {
        clearRunIdentity();
      }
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

  for (const runner of ["vitest", "jest", "playwright"] as const) {
    it(`passes the loaded config to ${runner} as AUTOMETA_CONFIG`, async () => {
      await orchestrate({
        cwd: "/nonexistent-project",
        config: config(runner),
        patterns: ["features/a.feature"],
        configPath: "/nonexistent-project/config/autometa.ci.config.ts",
        groups: undefined,
        modules: undefined,
      });

      expect(spawnEnv().AUTOMETA_CONFIG).toBe(resolve("/nonexistent-project/config/autometa.ci.config.ts"));
    });
  }

  for (const runner of ["vitest", "jest", "playwright"] as const) {
    it(`starts ${runner} with the manifest the CLI wrote as AUTOMETA_MANIFEST`, async () => {
      const prepareManifest = vi.fn(async () => "/nonexistent-project/.cache/manifests/abc.json");
      await orchestrate({
        cwd: "/nonexistent-project",
        config: config(runner),
        patterns: ["features/a.feature"],
        prepareManifest,
        groups: undefined,
        modules: undefined,
      });

      expect(prepareManifest).toHaveBeenCalledTimes(1);
      expect(spawnEnv().AUTOMETA_MANIFEST).toBe(resolve("/nonexistent-project/.cache/manifests/abc.json"));
    });
  }

  it("does not touch AUTOMETA_MANIFEST when the manifest step returns nothing", async () => {
    await orchestrate({
      cwd: "/nonexistent-project",
      config: config("vitest"),
      patterns: ["features/a.feature"],
      prepareManifest: async () => undefined,
      groups: undefined,
      modules: undefined,
    });

    expect(spawnEnv().AUTOMETA_MANIFEST).toBe(process.env.AUTOMETA_MANIFEST);
  });

  describe("a config that names no runner, or names the built-in one", () => {
    let dir = "";

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), "autometa-runner-optional-"));
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    for (const runner of [undefined, "standalone"] as const) {
      const label = runner ?? "no runner";

      it(`runs the built-in runtime for ${label}, and starts no process`, async () => {
        const result = await orchestrate({ cwd: dir, config: config(runner), groups: undefined, modules: undefined });

        expect(result.runner).toBe("default");
        expect(spawnMock).not.toHaveBeenCalled();
      });

      it(`does not pick a host from the config files in the project for ${label}`, async () => {
        for (const file of ["vitest.config.ts", "jest.config.js", "playwright.config.ts"]) {
          writeFileSync(join(dir, file), "export default {};\n");
        }

        const result = await orchestrate({ cwd: dir, config: config(runner), groups: undefined, modules: undefined });

        expect(result.runner).toBe("default");
        expect(spawnMock).not.toHaveBeenCalled();
      });
    }

    it("still runs the host a config names, whatever config files the project has", async () => {
      writeFileSync(join(dir, "jest.config.js"), "module.exports = {};\n");

      const result = await orchestrate({ cwd: dir, config: config("vitest"), groups: undefined, modules: undefined });

      expect(result.runner).toBe("vitest");
      expect(spawnMock).toHaveBeenCalledTimes(1);
    });
  });

  it("does not prepare a manifest for the standalone runtime", async () => {
    const prepareManifest = vi.fn(async () => "/nonexistent-project/.cache/manifests/abc.json");
    const result = await orchestrate({
      cwd: "/nonexistent-project",
      config: config(undefined),
      prepareManifest,
      groups: undefined,
      modules: undefined,
    });

    expect(result.runner).toBe("default");
    expect(prepareManifest).not.toHaveBeenCalled();
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it("does not prepare a manifest in watch mode, where workers must see files that come and go", async () => {
    const prepareManifest = vi.fn(async () => "/nonexistent-project/.cache/manifests/abc.json");
    await orchestrate({
      cwd: "/nonexistent-project",
      config: config("vitest"),
      patterns: ["features/a.feature"],
      watch: true,
      prepareManifest,
      groups: undefined,
      modules: undefined,
    });

    expect(prepareManifest).not.toHaveBeenCalled();
    expect(spawnEnv().AUTOMETA_MANIFEST).toBe(process.env.AUTOMETA_MANIFEST);
  });

  it("hands config-derived feature patterns to the runner as absolute paths when the project root differs from cwd", async () => {
    await orchestrate({
      cwd: "/repo/app",
      projectRoot: "/repo",
      config: config("vitest"),
      groups: undefined,
      modules: undefined,
    });

    expect(spawnArgs()).toContain(resolve("/repo/features"));
    expect(spawnMock.mock.calls[0]?.[2]?.cwd).toBe("/repo/app");
  });

  it("leaves command-line patterns alone when the project root differs from cwd", async () => {
    await orchestrate({
      cwd: "/repo/app",
      projectRoot: "/repo",
      config: config("jest"),
      patterns: ["local/a.feature"],
      groups: undefined,
      modules: undefined,
    });

    expect(spawnArgs()).toContain("local/a.feature");
  });

  it("keeps config-derived patterns relative when cwd is the project root", async () => {
    await orchestrate({
      cwd: "/repo",
      projectRoot: "/repo",
      config: config("jest"),
      groups: undefined,
      modules: undefined,
    });

    expect(spawnArgs()).toContain("features");
  });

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
    expect(spawnEnv().AUTOMETA_CONFIG).toBe(process.env.AUTOMETA_CONFIG);
  });

  it("forwards model-resolved selectedFeatures when -g/-m are given without relativeRoots", async () => {
    await orchestrate({
      cwd: "/repo",
      projectRoot: "/repo",
      config: {
        runner: "vitest",
        roots: { features: ["src/features", "src/groups"], steps: ["src/suite.ts"] },
        modules: {
          groups: {
            api: { root: "src/groups/api", modules: ["orders"] },
          },
        },
      } as ExecutorConfig,
      groups: ["api"],
      modules: ["orders"],
      selectedFeatures: [
        "src/groups/api/orders/orders.feature",
        "src/features/hoisted.feature",
      ],
    });

    expect(spawnArgs().slice(-3)).toEqual([
      "run",
      "src/groups/api/orders/orders.feature",
      "src/features/hoisted.feature",
    ]);
  });

  it("handles fallback -m/-g filtering without relativeRoots for nested module declarations and group-only selection", async () => {
    await orchestrate({
      cwd: "/repo",
      projectRoot: "/repo",
      config: {
        runner: "jest",
        roots: { features: ["src/features", "src/groups"], steps: ["src/suite.ts"] },
        modules: {
          groups: {
            api: { root: "src/groups/api", modules: [{ name: "orders", submodules: ["refunds"] }] },
            counter: { root: "src/groups/counter", modules: [] },
          },
        },
      } as ExecutorConfig,
      groups: ["api"],
      modules: ["refunds"],
    });
    expect(spawnArgs()).toContain("src/groups/api/orders/refunds/**/*.feature");

    spawnMock.mockReset();
    mockSpawnExit(0);
    await orchestrate({
      cwd: "/repo",
      projectRoot: "/repo",
      config: {
        runner: "jest",
        roots: { features: ["src/groups"], steps: ["src/suite.ts"] },
        modules: {
          groups: {
            counter: { root: "src/groups/counter", modules: [] },
          },
        },
      } as ExecutorConfig,
      groups: ["counter"],
      modules: undefined,
    });
    expect(spawnArgs()).toContain("src/groups/counter/**/*.feature");
  });
});
