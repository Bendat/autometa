import { promises as fs } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";

import type { ExecutorConfig } from "@autometa/config";
import { ProjectError } from "@autometa/project";
import type { LoadedExecutorConfig } from "../loaders/config";
import type { RuntimeSummary } from "../runtime/types";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

import { runFeatures } from "./run";

const loadExecutorConfigMock = vi.fn();
const expandFilePatternsMock = vi.fn();
const registerFeaturesMock = vi.fn();
const createCliRuntimeMock = vi.fn();
const registerSharedPluginMock = vi.fn();
const getSharedPluginsMock = vi.fn();
const createLoggingPluginMock = vi.fn();
const orchestrateMock = vi.fn();
const prepareRunManifestMock = vi.fn();
const runPreflightMock = vi.fn();

// What the plan reads of the runtime besides `runtime` and `execute`: where each feature's registrations end, and whether
// anything is focused. The sessions are for a run with workers, which these tests do not start.
const partsOfTheRuntime = {
  checkpoint: () => ({ children: 0, callbacks: 0 }),
  focused: () => false,
  openSession: vi.fn(),
};

vi.mock("../loaders/config", () => ({
  loadExecutorConfig: (...args: unknown[]) => loadExecutorConfigMock(...args),
}));

vi.mock("../utils/glob", () => ({
  expandFilePatterns: (...args: unknown[]) => expandFilePatternsMock(...args),
}));

// Placing features on nodes and registering them is `registerFeatures`' job, covered end to end by
// run.standalone.differential.test.ts. These tests are about what `runFeatures` hands it and does with the result.
vi.mock("../runtime/standalone-features", () => ({
  registerFeatures: (...args: unknown[]) => registerFeaturesMock(...args),
}));

vi.mock("../runtime/cli-runtime", () => ({
  createCliRuntime: (...args: unknown[]) => createCliRuntimeMock(...args),
}));

vi.mock("@autometa/http", () => ({
  HTTP: {
    registerSharedPlugin: (...args: unknown[]) => registerSharedPluginMock(...args),
    getSharedPlugins: (...args: unknown[]) => getSharedPluginsMock(...args),
  },
  createLoggingPlugin: (...args: unknown[]) => createLoggingPluginMock(...args),
}));

vi.mock("../utils/project-manifest", async () => {
  // The AM1207 check is real (the file-system check the tests exercise); only the manifest is replaced.
  const actual = await vi.importActual<typeof import("../utils/project-manifest")>("../utils/project-manifest");
  return {
    ...actual,
    prepareRunManifest: (...args: unknown[]) => prepareRunManifestMock(...args),
  };
});

vi.mock("../preflight", async () => {
  const policy = await vi.importActual<typeof import("../preflight/policy")>("../preflight/policy");
  return {
    PREFLIGHT_ENV_VAR: policy.PREFLIGHT_ENV_VAR,
    preflightEnabled: policy.preflightEnabled,
    runPreflight: (...args: unknown[]) => runPreflightMock(...args),
  };
});

vi.mock("../orchestrator", () => ({
  orchestrate: (...args: unknown[]) => orchestrateMock(...args),
  isNativeRunnerAvailable: () => true,
}));

/** A feature file on disk, so a path typed on the command line exists (AM1207 stops a run that names a missing one). */
const writeFeature = async (root: string, relative: string): Promise<void> => {
  await fs.mkdir(dirname(join(root, relative)), { recursive: true });
  await fs.writeFile(join(root, relative), "Feature: Example\n");
};

describe("runFeatures", () => {
  let cwd: string;
  let cacheDir: string;
  const defaultSummary: RuntimeSummary = {
    total: 0,
    passed: 0,
    failed: 0,
    skipped: 0,
    pending: 0,
    inconclusive: 0,
    judgeError: 0,
    budgetExceeded: 0,
    flaky: 0,
    held: 0,
    durationMs: 0,
    success: true,
    scenarios: [],
  };

  beforeEach(async () => {
    vi.resetAllMocks();
    cwd = await fs.mkdtemp(join(tmpdir(), "autometa-cli-test-"));
    cacheDir = join(cwd, ".autometa", "cache");
    process.env.AUTOMETA_CACHE_DIR = cacheDir;
    await fs.mkdir(cacheDir, { recursive: true });
    createCliRuntimeMock.mockReturnValue({
      runtime: { label: "runtime" },
      execute: vi.fn().mockResolvedValue(defaultSummary),
      ...partsOfTheRuntime,
    });
    registerFeaturesMock.mockResolvedValue({ plans: [], failures: [] });
    getSharedPluginsMock.mockReturnValue([]);
    createLoggingPluginMock.mockImplementation(() => ({ name: "http-logging" }));
    orchestrateMock.mockResolvedValue({ success: true, exitCode: 0, runner: "default" });
    runPreflightMock.mockResolvedValue({ status: "clean", durationMs: 1 });
  });

  afterEach(async () => {
    vi.clearAllMocks();
    delete process.env.AUTOMETA_CACHE_DIR;
    if (cwd) {
      await fs.rm(cwd, { recursive: true, force: true });
    }
  });

  it("throws when no feature files are discovered", async () => {
    const executorConfig: ExecutorConfig = {
      runner: "vitest",
      roots: {
        features: ["features"],
        steps: ["steps"],
      },
    };

    const loadedConfig: LoadedExecutorConfig = {
      filePath: join(cwd, "autometa.config.ts"),
      config: {} as never,
      resolved: {
        environment: "default",
        config: executorConfig,
      },
    };

    loadExecutorConfigMock.mockResolvedValue(loadedConfig);
    expandFilePatternsMock.mockResolvedValue([]);

    await expect(runFeatures({ cwd, mode: "standalone" })).rejects.toThrowError(
      'No feature files found for patterns: "features"'
    );

    expect(loadExecutorConfigMock).toHaveBeenCalledWith(cwd, {});
    expect(registerSharedPluginMock).not.toHaveBeenCalled();
  });

  describe("feature paths typed on the command line (AM1207)", () => {
    const executorConfigFor = (): LoadedExecutorConfig => ({
      filePath: join(cwd, "autometa.config.ts"),
      config: {} as never,
      resolved: {
        environment: "default",
        config: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] } },
      },
    });

    const failureOf = async (promise: Promise<unknown>): Promise<ProjectError> => {
      try {
        await promise;
      } catch (error) {
        return error as ProjectError;
      }
      throw new Error("expected the run to fail");
    };

    it("stops with AM1207 and exit code 2 when a feature file does not exist, before the config loads", async () => {
      const error = await failureOf(
        runFeatures({ cwd, mode: "standalone", patterns: ["features/nope.feature"] })
      );

      expect(error).toBeInstanceOf(ProjectError);
      expect(error.code).toBe("AM1207");
      expect(error.exitCode).toBe(2);
      expect(error.message).toBe(
        'AM1207 error: Feature path "features/nope.feature" does not exist. Check the spelling; paths are relative to the folder you run from.'
      );
      expect(loadExecutorConfigMock).not.toHaveBeenCalled();
      expect(registerFeaturesMock).not.toHaveBeenCalled();
    });

    it("stops with AM1207 when a folder does not exist", async () => {
      const error = await failureOf(runFeatures({ cwd, mode: "standalone", patterns: ["features/missing"] }));

      expect(error.code).toBe("AM1207");
      expect(error.exitCode).toBe(2);
      expect(error.message).toContain('"features/missing"');
    });

    it("names every missing path in one error", async () => {
      const error = await failureOf(
        runFeatures({ cwd, mode: "standalone", patterns: ["features/a.feature", "features/b.feature"] })
      );

      expect(error.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(["AM1207", "AM1207"]);
      expect(error.message).toContain('"features/a.feature"');
      expect(error.message).toContain('"features/b.feature"');
    });

    it.each(["features/@smoke/missing.feature", "features/a+b.feature", "features/a,b.feature"])(
      "stops with AM1207 for %s: `@`, `+` and `,` alone are file name characters, not glob syntax",
      async (pattern) => {
        const error = await failureOf(runFeatures({ cwd, mode: "standalone", patterns: [pattern] }));

        expect(error.code).toBe("AM1207");
        expect(error.message).toContain(`"${pattern}"`);
      }
    );

    it("stops before the native runner starts, so Vitest, Jest and Playwright never see the typo", async () => {
      loadExecutorConfigMock.mockResolvedValue(executorConfigFor());

      const error = await failureOf(runFeatures({ cwd, patterns: ["features/nope.feature"] }));

      expect(error.code).toBe("AM1207");
      expect(orchestrateMock).not.toHaveBeenCalled();
      expect(prepareRunManifestMock).not.toHaveBeenCalled();
    });

    it("keeps the message for a glob that matches no file: a glob is a pattern, not a path", async () => {
      loadExecutorConfigMock.mockResolvedValue(executorConfigFor());
      expandFilePatternsMock.mockResolvedValue([]);

      const error = await failureOf(
        runFeatures({ cwd, mode: "standalone", patterns: ["features/missing-*.feature"] })
      );

      expect(error).not.toBeInstanceOf(ProjectError);
      expect(error.message).toBe('No feature files found for patterns: "features/missing-*.feature"');
    });

    it("lets an existing feature file through to the run", async () => {
      await fs.mkdir(join(cwd, "features"), { recursive: true });
      await fs.writeFile(join(cwd, "features", "orders.feature"), "Feature: Orders\n");
      loadExecutorConfigMock.mockResolvedValue(executorConfigFor());
      expandFilePatternsMock.mockResolvedValue([join(cwd, "features", "orders.feature")]);

      await expect(
        runFeatures({ cwd, mode: "standalone", patterns: ["features/orders.feature"] })
      ).resolves.toMatchObject({ success: true });
      expect(loadExecutorConfigMock).toHaveBeenCalled();
    });
  });

  it("forwards an explicit --cache-dir to the config loader", async () => {
    const executorConfig: ExecutorConfig = {
      runner: "vitest",
      roots: { features: ["features"], steps: ["steps"] },
    };
    loadExecutorConfigMock.mockResolvedValue({
      filePath: join(cwd, "autometa.config.ts"),
      config: {} as never,
      resolved: { environment: "default", config: executorConfig },
    } satisfies LoadedExecutorConfig);
    expandFilePatternsMock.mockResolvedValue([]);
    const explicit = join(cwd, "custom-cache");

    await expect(
      runFeatures({ cwd, mode: "standalone", cacheDir: explicit })
    ).rejects.toThrowError("No feature files found");

    expect(loadExecutorConfigMock).toHaveBeenCalledWith(cwd, { cacheDir: explicit });
  });

  it("passes module and group filters to the config loader", async () => {
    const executorConfig: ExecutorConfig = {
      runner: "vitest",
      roots: {
        features: ["features"],
        steps: ["steps"],
      },
    };

    const loadedConfig: LoadedExecutorConfig = {
      filePath: join(cwd, "autometa.config.ts"),
      config: {} as never,
      resolved: {
        environment: "default",
        config: executorConfig,
      },
    };

    loadExecutorConfigMock.mockResolvedValue(loadedConfig);
    expandFilePatternsMock.mockResolvedValue([]);

    await expect(
      runFeatures({
        cwd,
        mode: "standalone",
        groups: ["backoffice"],
        modules: ["orders:cancellations"],
      })
    ).rejects.toThrowError('No feature files found for patterns: "features"');

    expect(loadExecutorConfigMock).toHaveBeenCalledWith(cwd, {
      groups: ["backoffice"],
      modules: ["orders:cancellations"],
    });
  });

  it("passes environment selection to the config loader", async () => {
    const executorConfig: ExecutorConfig = {
      runner: "vitest",
      roots: {
        features: ["features"],
        steps: ["steps"],
      },
    };

    const loadedConfig: LoadedExecutorConfig = {
      filePath: join(cwd, "autometa.config.ts"),
      config: {} as never,
      resolved: {
        environment: "hoisted",
        config: executorConfig,
      },
    };

    loadExecutorConfigMock.mockResolvedValue(loadedConfig);
    expandFilePatternsMock.mockResolvedValue([]);

    await expect(
      runFeatures({
        cwd,
        mode: "standalone",
        environment: "hoisted",
      })
    ).rejects.toThrowError('No feature files found for patterns: "features"');

    expect(loadExecutorConfigMock).toHaveBeenCalledWith(cwd, {
      environment: "hoisted",
    });
  });

  it("forwards the selected environment to the native runner orchestrator", async () => {
    const executorConfig: ExecutorConfig = {
      runner: "vitest",
      roots: { features: ["features"], steps: ["steps"] },
    };
    loadExecutorConfigMock.mockResolvedValue({
      filePath: join(cwd, "autometa.config.ts"),
      config: {} as never,
      resolved: { environment: "ci", config: executorConfig },
    } satisfies LoadedExecutorConfig);
    orchestrateMock.mockResolvedValue({ success: true, exitCode: 0, runner: "vitest" });

    await runFeatures({ cwd, environment: "ci" });
    expect(orchestrateMock).toHaveBeenCalledWith(expect.objectContaining({ environment: "ci" }));

    orchestrateMock.mockClear();
    await runFeatures({ cwd });
    expect(orchestrateMock.mock.calls[0]?.[0]).not.toHaveProperty("environment");
  });

  describe("the preflight", () => {
    const preflightConfig: ExecutorConfig = {
      runner: "vitest",
      roots: { features: ["features"], steps: ["steps"] },
      test: { tagFilter: "@smoke" },
    };
    const configFile = (): string => join(cwd, "config", "autometa.ci.config.ts");

    const start = async (options: Parameters<typeof runFeatures>[0] = {}): Promise<void> => {
      loadExecutorConfigMock.mockResolvedValue({
        filePath: configFile(),
        config: { label: "config" } as never,
        resolved: { environment: "ci", config: preflightConfig },
      } satisfies LoadedExecutorConfig);
      orchestrateMock.mockResolvedValue({ success: true, exitCode: 0, runner: "vitest" });
      runPreflightMock.mockResolvedValue({ status: "clean", durationMs: 1 });
      await runFeatures({ cwd, ...options });
    };

    it("runs before the orchestrator starts a runner, with what this run resolved", async () => {
      await writeFeature(cwd, "features/a.feature");
      const order: string[] = [];
      runPreflightMock.mockImplementation(async () => {
        order.push("preflight");
        return { status: "clean", durationMs: 1 };
      });
      orchestrateMock.mockImplementation(async () => {
        order.push("orchestrate");
        return { success: true, exitCode: 0, runner: "vitest" };
      });
      loadExecutorConfigMock.mockResolvedValue({
        filePath: configFile(),
        config: { label: "config" } as never,
        resolved: { environment: "ci", config: preflightConfig },
      } satisfies LoadedExecutorConfig);

      await runFeatures({ cwd, environment: "ci", tags: "@smoke", groups: ["billing"], patterns: ["features/a.feature"], strict: true, verbose: true });

      expect(order).toEqual(["preflight", "orchestrate"]);
      expect(runPreflightMock).toHaveBeenCalledWith({
        cwd,
        projectRoot: join(cwd, "config"),
        config: { label: "config" },
        configPath: configFile(),
        cacheDir: expect.any(String),
        effectiveTags: "@smoke",
        environment: "ci",
        tags: "@smoke",
        groups: ["billing"],
        modules: undefined,
        patterns: ["features/a.feature"],
        strict: true,
        verbose: true,
      });
    });

    it("runs before the standalone runtime too", async () => {
      expandFilePatternsMock.mockResolvedValue([]);
      loadExecutorConfigMock.mockResolvedValue({
        filePath: configFile(),
        config: { label: "config" } as never,
        resolved: { environment: "ci", config: preflightConfig },
      } satisfies LoadedExecutorConfig);
      runPreflightMock.mockResolvedValue({ status: "clean", durationMs: 1 });

      await expect(runFeatures({ cwd, mode: "standalone" })).rejects.toThrow("No feature files found");

      expect(runPreflightMock).toHaveBeenCalledTimes(1);
    });

    it("is skipped with preflight: false, under a dry run, and by AUTOMETA_PREFLIGHT=0", async () => {
      await start({ preflight: false });
      await start({ dryRun: true });
      expect(runPreflightMock).not.toHaveBeenCalled();

      const previous = process.env.AUTOMETA_PREFLIGHT;
      try {
        process.env.AUTOMETA_PREFLIGHT = "0";
        await start();
      } finally {
        if (previous === undefined) {
          delete process.env.AUTOMETA_PREFLIGHT;
        } else {
          process.env.AUTOMETA_PREFLIGHT = previous;
        }
      }
      expect(runPreflightMock).not.toHaveBeenCalled();
    });

    it("stops the run before any runner starts when the preflight throws", async () => {
      const stop = Object.assign(new Error("Preflight: 1 error."), { exitCode: 3 });
      loadExecutorConfigMock.mockResolvedValue({
        filePath: configFile(),
        config: { label: "config" } as never,
        resolved: { environment: "ci", config: preflightConfig },
      } satisfies LoadedExecutorConfig);
      runPreflightMock.mockRejectedValue(stop);

      await expect(runFeatures({ cwd })).rejects.toBe(stop);

      expect(orchestrateMock).not.toHaveBeenCalled();
      expect(prepareRunManifestMock).not.toHaveBeenCalled();
    });
  });

  describe("the project manifest", () => {
    const manifestConfig: ExecutorConfig = {
      runner: "vitest",
      roots: { features: ["features"], steps: ["steps"] },
      test: { tagFilter: "@smoke" },
    };

    const prepare = async (options: Parameters<typeof runFeatures>[0] = {}): Promise<void> => {
      const loaded = {
        filePath: join(cwd, "config", "autometa.ci.config.ts"),
        config: { label: "config" } as never,
        resolved: { environment: "ci", config: manifestConfig },
      } satisfies LoadedExecutorConfig;
      loadExecutorConfigMock.mockResolvedValue(loaded);
      orchestrateMock.mockResolvedValue({ success: true, exitCode: 0, runner: "vitest" });
      await runFeatures({ cwd, ...options });
    };

    const callPrepare = async (): Promise<string | undefined> => {
      const hook = orchestrateMock.mock.calls[0]?.[0]?.prepareManifest as () => Promise<string | undefined>;
      return hook();
    };

    it("is prepared for the orchestrator with what this run resolved", async () => {
      await writeFeature(cwd, "features/a.feature");
      prepareRunManifestMock.mockResolvedValue({ status: "written", path: "/cache/manifests/abc.json" });
      await prepare({
        environment: "ci",
        tags: "@smoke",
        groups: ["billing"],
        modules: ["invoices"],
        patterns: ["features/a.feature"],
        strict: true,
        cacheDir: join(cwd, "own-cache"),
      });

      // Nothing is written until the orchestrator has found a native runner.
      expect(prepareRunManifestMock).not.toHaveBeenCalled();
      await expect(callPrepare()).resolves.toBe("/cache/manifests/abc.json");

      expect(prepareRunManifestMock).toHaveBeenCalledWith({
        cwd,
        projectRoot: join(cwd, "config"),
        config: { label: "config" },
        configPath: join(cwd, "config", "autometa.ci.config.ts"),
        effectiveTags: "@smoke",
        cacheDir: join(cwd, "own-cache"),
        environment: "ci",
        tags: "@smoke",
        groups: ["billing"],
        modules: ["invoices"],
        patterns: ["features/a.feature"],
        strict: true,
      });
    });

    it("writes the model the preflight resolved, so the step files are not imported a second time", async () => {
      const model = { schema: "autometa.project/v1", rev: "abc", definitions: true };
      runPreflightMock.mockResolvedValue({ status: "clean", durationMs: 1, model });
      prepareRunManifestMock.mockResolvedValue({ status: "written", path: "/cache/manifests/abc.json", definitions: true });
      await prepare();
      await callPrepare();

      expect(prepareRunManifestMock).toHaveBeenCalledWith(expect.objectContaining({ model }));
    });

    it("writes a static manifest when no preflight ran (--no-preflight, --dry-run) or it could not finish", async () => {
      prepareRunManifestMock.mockResolvedValue({ status: "written", path: "/cache/manifests/abc.json" });
      await prepare({ preflight: false });
      await callPrepare();
      expect(prepareRunManifestMock.mock.calls[0]?.[0]).toMatchObject({ model: undefined });

      orchestrateMock.mockClear();
      prepareRunManifestMock.mockClear();
      runPreflightMock.mockResolvedValue({ status: "incomplete", durationMs: 1 });
      await prepare();
      await callPrepare();
      expect(prepareRunManifestMock.mock.calls[0]?.[0]).toMatchObject({ model: undefined });
    });

    it("hands the orchestrator nothing when the user already named a manifest", async () => {
      prepareRunManifestMock.mockResolvedValue({ status: "user", path: "/theirs/project.json" });
      await prepare();

      await expect(callPrepare()).resolves.toBeUndefined();
    });

    it("hands the orchestrator nothing when the manifest could not be written", async () => {
      prepareRunManifestMock.mockResolvedValue({ status: "failed" });
      await prepare();

      await expect(callPrepare()).resolves.toBeUndefined();
    });

    it("is not prepared for the standalone runtime", async () => {
      const loaded = {
        filePath: join(cwd, "autometa.config.ts"),
        config: {} as never,
        resolved: { environment: "default", config: manifestConfig },
      } satisfies LoadedExecutorConfig;
      loadExecutorConfigMock.mockResolvedValue(loaded);
      expandFilePatternsMock.mockResolvedValue([]);

      await expect(runFeatures({ cwd, mode: "standalone" })).rejects.toThrowError("No feature files found");

      expect(orchestrateMock).not.toHaveBeenCalled();
      expect(prepareRunManifestMock).not.toHaveBeenCalled();
    });
  });

  it("warns with AM3104 that --format messages writes nothing under a native runner", async () => {
    const executorConfig: ExecutorConfig = {
      runner: "vitest",
      roots: { features: ["features"], steps: ["steps"] },
    };
    loadExecutorConfigMock.mockResolvedValue({
      filePath: join(cwd, "autometa.config.ts"),
      config: {} as never,
      resolved: { environment: "default", config: executorConfig },
    } satisfies LoadedExecutorConfig);
    orchestrateMock.mockResolvedValue({ success: true, exitCode: 0, runner: "vitest" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await runFeatures({ cwd, formats: ["messages:out/run.ndjson"] });

    expect(warn).toHaveBeenCalledWith(
      'AM3104 warning: --format messages writes nothing under the "vitest" runner, so "out/run.ndjson" was not written. Add --standalone to run with the built-in runtime.'
    );
  });

  describe("--workers", () => {
    const nativeConfig = (): void => {
      const executorConfig: ExecutorConfig = {
        runner: "vitest",
        roots: { features: ["features"], steps: ["steps"] },
      };
      loadExecutorConfigMock.mockResolvedValue({
        filePath: join(cwd, "autometa.config.ts"),
        config: {} as never,
        resolved: { environment: "default", config: executorConfig },
      } satisfies LoadedExecutorConfig);
      orchestrateMock.mockResolvedValue({ success: true, exitCode: 0, runner: "vitest" });
    };

    afterEach(() => {
      delete process.env.AUTOMETA_WORKERS;
    });

    it("warns once with AM3504 that --workers does nothing under a native runner", async () => {
      nativeConfig();
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

      await runFeatures({ cwd, workers: 4 });

      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^AM3504 warning: --workers sets the standalone runtime's workers, so it does nothing under the "vitest" runner/u));
    });

    it("warns with AM3504 for AUTOMETA_WORKERS too, naming the variable", async () => {
      nativeConfig();
      process.env.AUTOMETA_WORKERS = "2";
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

      await runFeatures({ cwd });

      expect(warn).toHaveBeenCalledWith(expect.stringContaining("AM3504 warning: AUTOMETA_WORKERS sets the standalone runtime's workers"));
    });

    it("says nothing about test.workers under a native runner: a project may keep one config for two runners", async () => {
      const executorConfig: ExecutorConfig = {
        runner: "vitest",
        roots: { features: ["features"], steps: ["steps"] },
        test: { workers: 4 },
      };
      loadExecutorConfigMock.mockResolvedValue({
        filePath: join(cwd, "autometa.config.ts"),
        config: {} as never,
        resolved: { environment: "default", config: executorConfig },
      } satisfies LoadedExecutorConfig);
      orchestrateMock.mockResolvedValue({ success: true, exitCode: 0, runner: "vitest" });
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

      await runFeatures({ cwd });

      expect(warn).not.toHaveBeenCalled();
    });

    it("stops with AM1024 before choosing a runner when AUTOMETA_WORKERS is not a number of workers", async () => {
      nativeConfig();
      process.env.AUTOMETA_WORKERS = "many";

      await expect(runFeatures({ cwd })).rejects.toMatchObject({ code: "AM1024", exitCode: 2 });
      expect(orchestrateMock).not.toHaveBeenCalled();
    });
  });

  it("stops with AM1012 before choosing a runner when --format is invalid", async () => {
    const executorConfig: ExecutorConfig = {
      runner: "vitest",
      roots: { features: ["features"], steps: ["steps"] },
    };
    loadExecutorConfigMock.mockResolvedValue({
      filePath: join(cwd, "autometa.config.ts"),
      config: {} as never,
      resolved: { environment: "default", config: executorConfig },
    } satisfies LoadedExecutorConfig);

    await expect(runFeatures({ cwd, formats: ["html"] })).rejects.toMatchObject({ code: "AM1012", exitCode: 2 });
    expect(orchestrateMock).not.toHaveBeenCalled();
  });

  it("forwards the loaded config file to the native runner orchestrator", async () => {
    const executorConfig: ExecutorConfig = {
      runner: "vitest",
      roots: { features: ["features"], steps: ["steps"] },
    };
    const configFile = join(cwd, "config", "autometa.ci.config.ts");
    loadExecutorConfigMock.mockResolvedValue({
      filePath: configFile,
      config: {} as never,
      resolved: { environment: "default", config: executorConfig },
    } satisfies LoadedExecutorConfig);
    orchestrateMock.mockResolvedValue({ success: true, exitCode: 0, runner: "vitest" });

    await runFeatures({ cwd, configPath: "config/autometa.ci.config.ts" });

    expect(orchestrateMock).toHaveBeenCalledWith(expect.objectContaining({ configPath: configFile }));
  });

  it("warns when explicit patterns are combined with module selection", async () => {
    const executorConfig: ExecutorConfig = {
      runner: "vitest",
      roots: {
        features: ["src/features"],
        steps: ["steps"],
      },
      modules: {
        groups: {
          "brew-buddy": {
            root: "src/groups/brew-buddy",
            modules: ["menu"],
          },
        },
      },
    } as ExecutorConfig;

    const loadedConfig: LoadedExecutorConfig = {
      filePath: join(cwd, "autometa.config.ts"),
      config: {} as never,
      resolved: {
        environment: "default",
        config: executorConfig,
      },
    };

    loadExecutorConfigMock.mockResolvedValue(loadedConfig);
    expandFilePatternsMock.mockResolvedValue([]);

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await writeFeature(cwd, "src/features/example.feature");

    await expect(
      runFeatures({
        cwd,
        mode: "standalone",
        patterns: ["src/features/example.feature"],
        groups: ["brew-buddy"],
      })
    ).rejects.toThrowError();

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0]?.[0]).toContain("patterns");
    expect(warnSpy.mock.calls[0]?.[0]).toContain("-g/-m");

    warnSpy.mockRestore();
  });

  it("forwards runnerArgs to the native orchestrator", async () => {
    await writeFeature(cwd, "features/example.feature");
    const executorConfig: ExecutorConfig = {
      runner: "jest",
      roots: {
        features: ["features"],
        steps: ["steps"],
      },
    };

    const loadedConfig: LoadedExecutorConfig = {
      filePath: join(cwd, "autometa.config.ts"),
      config: {} as never,
      resolved: {
        environment: "default",
        config: executorConfig,
      },
    };

    loadExecutorConfigMock.mockResolvedValue(loadedConfig);
    orchestrateMock.mockResolvedValue({ success: true, exitCode: 0, runner: "jest" });

    const result = await runFeatures({
      cwd,
      patterns: ["features/example.feature"],
      runnerArgs: ["-t", "my test"],
    });

    expect(result.success).toBe(true);
    expect(orchestrateMock).toHaveBeenCalledTimes(1);
    expect(orchestrateMock.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        cwd,
        patterns: ["features/example.feature"],
        runnerArgs: ["-t", "my test"],
      })
    );
  });

  it("forwards tags and dry run to the config loader and the native orchestrator", async () => {
    const executorConfig: ExecutorConfig = {
      runner: "vitest",
      roots: {
        features: ["features"],
        steps: ["steps"],
      },
    };

    loadExecutorConfigMock.mockResolvedValue({
      filePath: join(cwd, "autometa.config.ts"),
      config: {} as never,
      resolved: { environment: "default", config: executorConfig },
    } satisfies LoadedExecutorConfig);
    orchestrateMock.mockResolvedValue({ success: true, exitCode: 0, runner: "vitest" });

    await runFeatures({ cwd, tags: "@smoke and not @slow", dryRun: true });

    expect(loadExecutorConfigMock).toHaveBeenCalledWith(cwd, {
      tags: "@smoke and not @slow",
    });
    expect(orchestrateMock.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ tags: "@smoke and not @slow", dryRun: true })
    );
  });

  it("scopes AUTOMETA_DRY_RUN to feature registration in standalone dry runs", async () => {
    const executorConfig: ExecutorConfig = {
      runner: "vitest",
      roots: { features: ["features"], steps: ["steps"] },
    };
    loadExecutorConfigMock.mockResolvedValue({
      filePath: join(cwd, "autometa.config.ts"),
      config: {} as never,
      resolved: { environment: "default", config: executorConfig },
    } satisfies LoadedExecutorConfig);
    expandFilePatternsMock.mockResolvedValue([]);

    delete process.env.AUTOMETA_DRY_RUN;
    // No feature files are found, so the run throws, but the env flag must not leak.
    await expect(runFeatures({ cwd, mode: "standalone", dryRun: true })).rejects.toThrowError(
      "No feature files found"
    );
    expect(process.env.AUTOMETA_DRY_RUN).toBeUndefined();
    expect(createCliRuntimeMock).toHaveBeenCalledWith(expect.objectContaining({ dryRun: true }));
  });

  it("hands the terminal report its settings from the executor config", async () => {
    const executorConfig: ExecutorConfig = {
      runner: "vitest",
      roots: {
        features: ["features"],
        steps: ["steps"],
      },
      reporting: {
        terminal: {
          logs: "all",
        },
      },
      test: { retries: 2, timeout: 5000 },
    } as ExecutorConfig;

    const loadedConfig: LoadedExecutorConfig = {
      filePath: join(cwd, "autometa.config.ts"),
      config: {} as never,
      resolved: {
        environment: "default",
        config: executorConfig,
      },
    };

    loadExecutorConfigMock.mockResolvedValue(loadedConfig);
    expandFilePatternsMock.mockResolvedValue([]);

    await expect(runFeatures({ cwd, mode: "standalone" })).rejects.toThrowError(
      'No feature files found for patterns: "features"'
    );

    expect(createCliRuntimeMock).toHaveBeenCalledTimes(1);
    expect(createCliRuntimeMock).toHaveBeenCalledWith(
      expect.objectContaining({
        root: cwd,
        // `test.retries` is how many times a scenario is run again: it may make that many attempts and one more.
        terminal: { logs: "all", attemptsAllowed: 3 },
      })
    );
  });

  it("registers HTTP logging when enabled", async () => {
    const executorConfig: ExecutorConfig = {
      runner: "vitest",
      roots: {
        features: ["features"],
        steps: ["steps"],
      },
      logging: {
        http: true,
      },
    };

    const featurePath = join(cwd, "features", "example.feature");

    const loadedConfig: LoadedExecutorConfig = {
      filePath: join(cwd, "autometa.config.ts"),
      config: {} as never,
      resolved: {
        environment: "default",
        config: executorConfig,
      },
    };

    loadExecutorConfigMock.mockResolvedValue(loadedConfig);
    expandFilePatternsMock.mockImplementation(async (patterns: readonly string[]) =>
      patterns.some((pattern) => pattern.endsWith(".feature")) ? [featurePath] : []
    );
    createCliRuntimeMock.mockReturnValue({
      runtime: {},
      execute: vi.fn().mockResolvedValue(defaultSummary),
      ...partsOfTheRuntime,
    });

    await runFeatures({ cwd, mode: "standalone" });

    expect(createLoggingPluginMock).toHaveBeenCalledTimes(1);
    expect(registerSharedPluginMock).toHaveBeenCalledTimes(1);
    expect(registerFeaturesMock).toHaveBeenCalledWith(expect.objectContaining({ featureFiles: [featurePath] }));
  });

  it("loads configuration, registers the features it finds, and executes them", async () => {
    const executorConfig: ExecutorConfig = {
      runner: "vitest",
      roots: {
        features: ["features"],
        steps: ["steps"],
        support: ["support"],
      },
    };

    const loadedConfig: LoadedExecutorConfig = {
      filePath: join(cwd, "autometa.config.ts"),
      config: {} as never,
      resolved: {
        environment: "default",
        config: executorConfig,
      },
    };

    const featurePath = join(cwd, "features", "example.feature");

    loadExecutorConfigMock.mockResolvedValue(loadedConfig);
    expandFilePatternsMock.mockImplementation(async (patterns: readonly string[]) =>
      patterns.some((pattern) => pattern.endsWith(".feature")) ? [featurePath] : []
    );

    const runtime = { label: "runtime" };
    const summary: RuntimeSummary = {
      total: 1,
      passed: 1,
      failed: 0,
      skipped: 0,
      pending: 0,
      inconclusive: 0,
      judgeError: 0,
      budgetExceeded: 0,
      flaky: 0,
      held: 0,
      durationMs: 25,
      success: true,
      scenarios: [],
    };

    createCliRuntimeMock.mockReturnValue({
      runtime,
      execute: vi.fn().mockResolvedValue(summary),
      ...partsOfTheRuntime,
    });

    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const result = await runFeatures({ cwd, mode: "standalone" });

    expect(result).toEqual(summary);
    expect(registerFeaturesMock).toHaveBeenCalledTimes(1);
    expect(registerFeaturesMock).toHaveBeenCalledWith(
      expect.objectContaining({
        projectRoot: cwd,
        executorConfig,
        environment: "default",
        featureFiles: [featurePath],
        runtime,
      })
    );

    const loggedSummary = consoleLogSpy.mock.calls[0]?.[0] as string | undefined;
    expect(typeof loggedSummary).toBe("string");
    // eslint-disable-next-line no-control-regex
    const normalizedSummary = (loggedSummary ?? "").replace(/\x1B\[[0-9;]*m/g, "");
    expect(normalizedSummary).toContain("Environment: default");
    expect(normalizedSummary).toContain("Total: 1");
    expect(normalizedSummary).toContain("Passed: 1");

    consoleLogSpy.mockRestore();
  });
});
