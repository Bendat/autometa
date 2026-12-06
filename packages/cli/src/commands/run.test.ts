import { promises as fs } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";

import type { ExecutorConfig } from "@autometa/config";
import type { LoadedExecutorConfig } from "../loaders/config";
import type { RuntimeSummary } from "../runtime/types";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

import { runFeatures } from "./run";

const loadExecutorConfigMock = vi.fn();
const expandFilePatternsMock = vi.fn();
const loadModuleMock = vi.fn();
const cucumberRunnerBuilderMock = vi.fn();
const parseGherkinMock = vi.fn();
const createCliRuntimeMock = vi.fn();
const registerSharedPluginMock = vi.fn();
const getSharedPluginsMock = vi.fn();
const createLoggingPluginMock = vi.fn();
const compileModulesMock = vi.fn();
const setStepsMock = vi.fn();
const orchestrateMock = vi.fn();
const prepareRunManifestMock = vi.fn();
const runPreflightMock = vi.fn();

vi.mock("../loaders/config", () => ({
  loadExecutorConfig: (...args: unknown[]) => loadExecutorConfigMock(...args),
}));

vi.mock("../utils/glob", () => ({
  expandFilePatterns: (...args: unknown[]) => expandFilePatternsMock(...args),
}));

vi.mock("../loaders/module-loader", () => ({
  loadModule: (...args: unknown[]) => loadModuleMock(...args),
}));

vi.mock("@autometa/runner", () => ({
  CucumberRunner: {
    builder: (...args: unknown[]) => cucumberRunnerBuilderMock(...args),
    setSteps: (...args: unknown[]) => setStepsMock(...args),
  },
  STEPS_ENVIRONMENT_META: Symbol.for("@autometa/runner:steps-environment-meta"),
}));

vi.mock("@autometa/gherkin", () => ({
  parseGherkin: (...args: unknown[]) => parseGherkinMock(...args),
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

vi.mock("../compiler/module-compiler", () => ({
  compileModules: (...args: unknown[]) => compileModulesMock(...args),
}));

vi.mock("../utils/project-manifest", () => ({
  prepareRunManifest: (...args: unknown[]) => prepareRunManifestMock(...args),
}));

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

describe("runFeatures", () => {
  let cwd: string;
  let cacheDir: string;
  let bundlePath: string;
  const defaultSummary: RuntimeSummary = {
    total: 0,
    passed: 0,
    failed: 0,
    skipped: 0,
    pending: 0,
    durationMs: 0,
    success: true,
    scenarios: [],
  };

  beforeEach(async () => {
    vi.resetAllMocks();
    // These tests stub the earlier loader's collaborators (compileModules, expandFilePatterns, the
    // runner), so they run that path. The project-model path is covered end to end by
    // run.standalone.differential.test.ts, which drives the built CLI over the conformance projects.
    process.env.AUTOMETA_STANDALONE_LEGACY = "1";
    cwd = await fs.mkdtemp(join(tmpdir(), "autometa-cli-test-"));
    cacheDir = join(cwd, ".autometa", "cache");
    process.env.AUTOMETA_CACHE_DIR = cacheDir;
    await fs.mkdir(cacheDir, { recursive: true });
    bundlePath = join(cacheDir, "__modules__.mjs");
    await fs.writeFile(bundlePath, "export const modules = [];\nexport default modules;\n", "utf8");
    createCliRuntimeMock.mockReturnValue({
      runtime: { label: "runtime" },
      execute: vi.fn().mockResolvedValue(defaultSummary),
    });
    loadModuleMock.mockResolvedValue({});
    getSharedPluginsMock.mockReturnValue([]);
    createLoggingPluginMock.mockImplementation(() => ({ name: "http-logging" }));
    compileModulesMock.mockResolvedValue({ bundlePath, format: "esm" });
    orchestrateMock.mockResolvedValue({ success: true, exitCode: 0, runner: "default" });
    runPreflightMock.mockResolvedValue({ status: "clean", durationMs: 1 });
  });

  afterEach(async () => {
    vi.clearAllMocks();
    delete process.env.AUTOMETA_CACHE_DIR;
    delete process.env.AUTOMETA_STANDALONE_LEGACY;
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
    expect(compileModulesMock).not.toHaveBeenCalled();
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

  it("selects the root steps environment for hoisted features by default", async () => {
    const executorConfig: ExecutorConfig = {
      runner: "vitest",
      roots: {
        features: ["src/features/**/*.feature"],
        steps: ["steps"],
      },
      modules: {
        stepScoping: "scoped",
        // Default behavior: hoisted features require @scope tags
        hoistedFeatures: {
          scope: "tag",
        },
        groups: {
          api: {
            root: "src/groups/api",
            modules: ["example"],
          },
        },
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

    const featureAbs = join(cwd, "src", "features", "api", "example", "get-example.feature");
    await fs.mkdir(dirname(featureAbs), { recursive: true });
    await fs.writeFile(featureAbs, "Feature: Hoisted\n", "utf8");

    // Provide at least one module file so the CLI imports the compiled bundle.
    expandFilePatternsMock.mockImplementation(async (patterns: readonly string[]) => {
      if (patterns.some((pattern) => String(pattern).includes(".feature"))) {
        return [featureAbs];
      }
      return [join(cwd, "src", "groups", "api", "autometa.steps.ts")];
    });

    cucumberRunnerBuilderMock.mockReturnValue({
      steps: () => ({
        id: "fallback-env",
        coordinateFeature: () => ({ register: vi.fn() }),
        getPlan: () => ({
          root: { id: "root", kind: "root", name: "root", mode: "default", tags: [], steps: [], hooks: [], children: [], pending: false },
          stepsById: new Map(),
          hooksById: new Map(),
          scopesById: new Map(),
        }),
        Given: vi.fn(),
        When: vi.fn(),
        Then: vi.fn(),
      }),
    });

    // Bundle exports root + group environments for selection.
    await fs.writeFile(
      bundlePath,
      `
        const META = Symbol.for("@autometa/runner:steps-environment-meta");
        const makePlan = () => ({
          root: { id: "root", kind: "root", name: "root", mode: "default", tags: [], steps: [], hooks: [], children: [], pending: false },
          stepsById: new Map(),
          hooksById: new Map(),
          scopesById: new Map(),
        });
        const rootEnv = { id: "root-env", [META]: { kind: "root" }, coordinateFeature: () => ({ register() {} }), getPlan: makePlan, Given() {}, When() {}, Then() {} };
        const apiEnv = { id: "api-env", [META]: { kind: "group", group: "api" }, coordinateFeature: () => ({ register() {} }), getPlan: makePlan, Given() {}, When() {}, Then() {} };
        export default [rootEnv, apiEnv];
      `,
      "utf8"
    );

    parseGherkinMock.mockReturnValue({
      name: "Hoisted feature",
      tags: [],
      elements: [],
    });

    await runFeatures({ cwd, mode: "standalone" });

    // Without directory scoping or an @scope tag, this hoisted feature should resolve to "root".
    expect(setStepsMock).toHaveBeenCalledWith(expect.objectContaining({ id: "root-env" }));
  });

  it("selects the group steps environment for directory-scoped hoisted features", async () => {
    const executorConfig: ExecutorConfig = {
      runner: "vitest",
      roots: {
        features: ["src/features/**/*.feature"],
        steps: ["steps"],
      },
      modules: {
        stepScoping: "scoped",
        hoistedFeatures: {
          scope: "directory",
          strict: true,
        },
        groups: {
          api: {
            root: "src/groups/api",
            modules: ["example"],
          },
        },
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

    const featureAbs = join(cwd, "src", "features", "api", "example", "get-example.feature");
    await fs.mkdir(dirname(featureAbs), { recursive: true });
    await fs.writeFile(featureAbs, "Feature: Hoisted\n", "utf8");

    expandFilePatternsMock.mockImplementation(async (patterns: readonly string[]) => {
      if (patterns.some((pattern) => String(pattern).includes(".feature"))) {
        return [featureAbs];
      }
      return [join(cwd, "src", "groups", "api", "autometa.steps.ts")];
    });

    cucumberRunnerBuilderMock.mockReturnValue({
      steps: () => ({
        id: "fallback-env",
        coordinateFeature: () => ({ register: vi.fn() }),
        getPlan: () => ({
          root: { id: "root", kind: "root", name: "root", mode: "default", tags: [], steps: [], hooks: [], children: [], pending: false },
          stepsById: new Map(),
          hooksById: new Map(),
          scopesById: new Map(),
        }),
        Given: vi.fn(),
        When: vi.fn(),
        Then: vi.fn(),
      }),
    });

    await fs.writeFile(
      bundlePath,
      `
        const META = Symbol.for("@autometa/runner:steps-environment-meta");
        const makePlan = () => ({
          root: { id: "root", kind: "root", name: "root", mode: "default", tags: [], steps: [], hooks: [], children: [], pending: false },
          stepsById: new Map(),
          hooksById: new Map(),
          scopesById: new Map(),
        });
        const rootEnv = { id: "root-env", [META]: { kind: "root" }, coordinateFeature: () => ({ register() {} }), getPlan: makePlan, Given() {}, When() {}, Then() {} };
        const apiEnv = { id: "api-env", [META]: { kind: "group", group: "api" }, coordinateFeature: () => ({ register() {} }), getPlan: makePlan, Given() {}, When() {}, Then() {} };
        export default [rootEnv, apiEnv];
      `,
      "utf8"
    );

    parseGherkinMock.mockReturnValue({
      name: "Hoisted feature",
      tags: [],
      elements: [],
    });

    await runFeatures({ cwd, mode: "standalone" });

    expect(setStepsMock).toHaveBeenCalledWith(expect.objectContaining({ id: "api-env" }));
  });

  it("stops the earlier runtime (AUTOMETA_STANDALONE_LEGACY) with an AM2108 error when a directory-scoped feature implies a group the config does not declare", async () => {
    const executorConfig: ExecutorConfig = {
      runner: "vitest",
      roots: { features: ["src/features/**/*.feature"], steps: ["steps"] },
      modules: {
        stepScoping: "scoped",
        hoistedFeatures: { scope: "directory", strict: true },
        groups: { api: { root: "src/groups/api", modules: ["example"] } },
      },
    };
    loadExecutorConfigMock.mockResolvedValue({
      filePath: join(cwd, "autometa.config.ts"),
      config: {} as never,
      resolved: { environment: "default", config: executorConfig },
    } satisfies LoadedExecutorConfig);

    const featureAbs = join(cwd, "src", "features", "ghost", "get-ghost.feature");
    await fs.mkdir(dirname(featureAbs), { recursive: true });
    await fs.writeFile(featureAbs, "Feature: Ghost\n", "utf8");
    expandFilePatternsMock.mockImplementation(async (patterns: readonly string[]) =>
      patterns.some((pattern) => String(pattern).includes(".feature")) ? [featureAbs] : []
    );
    cucumberRunnerBuilderMock.mockReturnValue({
      steps: () => ({
        id: "fallback-env",
        coordinateFeature: () => ({ register: vi.fn() }),
        getPlan: () => ({
          root: { id: "root", kind: "root", name: "root", mode: "default", tags: [], steps: [], hooks: [], children: [], pending: false },
          stepsById: new Map(),
          hooksById: new Map(),
          scopesById: new Map(),
        }),
        Given: vi.fn(),
        When: vi.fn(),
        Then: vi.fn(),
      }),
    });
    parseGherkinMock.mockReturnValue({ name: "Ghost", tags: [], elements: [] });

    await expect(runFeatures({ cwd, mode: "standalone" })).rejects.toThrowError(
      /AM2108 error: Feature "src\/features\/ghost\/get-ghost\.feature" is under "src\/features" and implies group "ghost"/u
    );
  });

  it("does not downgrade inferred module scope when @scope(<group>) is present", async () => {
    const executorConfig: ExecutorConfig = {
      runner: "vitest",
      roots: {
        features: ["src/groups/**/*.feature"],
        steps: ["src/groups/**/*.steps.ts"],
      },
      modules: {
        stepScoping: "scoped",
        hoistedFeatures: {
          scope: "tag",
        },
        groups: {
          api: {
            root: "src/groups/api",
            modules: ["example"],
          },
        },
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

    const featureAbs = join(cwd, "src", "groups", "api", "example", "features", "get-example.feature");
    const stepAbs = join(cwd, "src", "groups", "api", "example", "steps", "example.steps.ts");
    await fs.mkdir(dirname(featureAbs), { recursive: true });
    await fs.mkdir(dirname(stepAbs), { recursive: true });
    await fs.writeFile(featureAbs, "Feature: Example\n", "utf8");
    await fs.writeFile(stepAbs, "export const noop = 1;\n", "utf8");

    expandFilePatternsMock.mockImplementation(async (patterns: readonly string[]) => {
      if (patterns.some((pattern) => String(pattern).includes(".feature"))) {
        return [featureAbs];
      }
      return [stepAbs];
    });

    cucumberRunnerBuilderMock.mockReturnValue({
      steps: () => ({
        id: "fallback-env",
        coordinateFeature: () => ({ register: vi.fn() }),
        getPlan: () => ({
          root: { id: "root", kind: "root", name: "root", mode: "default", tags: [], steps: [], hooks: [], children: [], pending: false },
          stepsById: new Map(),
          hooksById: new Map(),
          scopesById: new Map(),
        }),
        Given: vi.fn(),
        When: vi.fn(),
        Then: vi.fn(),
      }),
    });

    await fs.writeFile(
      bundlePath,
      `
        const META = Symbol.for("@autometa/runner:steps-environment-meta");
        const makePlan = () => {
          const step = {
            id: "api-example-step",
            source: { file: ${JSON.stringify(stepAbs)} },
          };
          const stepsById = new Map([["api-example-step", step]]);
          const root = {
            id: "root",
            kind: "root",
            name: "root",
            mode: "default",
            tags: [],
            steps: [],
            hooks: [],
            children: [],
            pending: false,
          };
          const scopesById = new Map([["root", root]]);
          return { root, stepsById, hooksById: new Map(), scopesById };
        };
        export const env = {
          id: "api-env",
          [META]: { kind: "group", group: "api" },
          coordinateFeature: ({ plan }) => {
            globalThis.__capturedPlan = plan;
            return { register() {} };
          },
          getPlan: makePlan,
          Given() {},
          When() {},
          Then() {},
        };
        export default [env];
      `,
      "utf8"
    );

    parseGherkinMock.mockReturnValue({
      name: "Example",
      tags: ["@scope(api)"],
      elements: [],
    });

    // Ensure we're observing the plan after scoping is applied.
    (globalThis as unknown as { __capturedPlan?: unknown }).__capturedPlan = undefined;

    await runFeatures({ cwd, mode: "standalone" });

    const captured = (globalThis as unknown as { __capturedPlan?: { stepsById?: Map<string, unknown> } })
      .__capturedPlan;
    expect(captured).toBeDefined();
    expect(captured?.stepsById).toBeInstanceOf(Map);
    expect(captured?.stepsById?.has("api-example-step")).toBe(true);
  });

  it("keeps registration order for equal-rank steps past step-9 (step-10 is after step-9)", async () => {
    const executorConfig: ExecutorConfig = {
      runner: "vitest",
      roots: {
        features: ["src/groups/**/*.feature"],
        steps: ["src/groups/**/*.steps.ts"],
      },
      modules: {
        stepScoping: "scoped",
        hoistedFeatures: {
          scope: "tag",
        },
        groups: {
          api: {
            root: "src/groups/api",
            modules: ["example"],
          },
        },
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

    const featureAbs = join(cwd, "src", "groups", "api", "example", "features", "get-example.feature");
    const stepAbs = join(cwd, "src", "groups", "api", "example", "steps", "example.steps.ts");
    await fs.mkdir(dirname(featureAbs), { recursive: true });
    await fs.mkdir(dirname(stepAbs), { recursive: true });
    await fs.writeFile(featureAbs, "Feature: Example\n", "utf8");
    await fs.writeFile(stepAbs, "export const noop = 1;\n", "utf8");

    expandFilePatternsMock.mockImplementation(async (patterns: readonly string[]) => {
      if (patterns.some((pattern) => String(pattern).includes(".feature"))) {
        return [featureAbs];
      }
      return [stepAbs];
    });

    cucumberRunnerBuilderMock.mockReturnValue({
      steps: () => ({
        id: "fallback-env",
        coordinateFeature: () => ({ register: vi.fn() }),
        getPlan: () => ({
          root: { id: "root", kind: "root", name: "root", mode: "default", tags: [], steps: [], hooks: [], children: [], pending: false },
          stepsById: new Map(),
          hooksById: new Map(),
          scopesById: new Map(),
        }),
        Given: vi.fn(),
        When: vi.fn(),
        Then: vi.fn(),
      }),
    });

    await fs.writeFile(
      bundlePath,
      `
        const META = Symbol.for("@autometa/runner:steps-environment-meta");
        const makePlan = () => {
          // Twelve equal-rank definitions with the counter-style ids the composer generates.
          const stepsById = new Map(
            Array.from({ length: 12 }, (_, i) => [
              "step-" + (i + 1),
              { id: "step-" + (i + 1), source: { file: ${JSON.stringify(stepAbs)} } },
            ])
          );
          const root = {
            id: "root",
            kind: "root",
            name: "root",
            mode: "default",
            tags: [],
            steps: [],
            hooks: [],
            children: [],
            pending: false,
          };
          const scopesById = new Map([["root", root]]);
          return { root, stepsById, hooksById: new Map(), scopesById };
        };
        export const env = {
          id: "api-env",
          [META]: { kind: "group", group: "api" },
          coordinateFeature: ({ plan }) => {
            globalThis.__capturedPlan = plan;
            return { register() {} };
          },
          getPlan: makePlan,
          Given() {},
          When() {},
          Then() {},
        };
        export default [env];
      `,
      "utf8"
    );

    parseGherkinMock.mockReturnValue({
      name: "Example",
      tags: ["@scope(api)"],
      elements: [],
    });

    // Ensure we're observing the plan after scoping is applied.
    (globalThis as unknown as { __capturedPlan?: unknown }).__capturedPlan = undefined;

    await runFeatures({ cwd, mode: "standalone" });

    const captured = (
      globalThis as unknown as {
        __capturedPlan?: { root: { children: { steps: { id: string }[] }[] } };
      }
    ).__capturedPlan;
    const featureScope = captured?.root.children.at(-1);
    expect(featureScope?.steps.map((step) => step.id)).toEqual(
      Array.from({ length: 12 }, (_, i) => `step-${i + 1}`)
    );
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

  it("configures reporter buffering from executor config", async () => {
    const executorConfig: ExecutorConfig = {
      runner: "vitest",
      roots: {
        features: ["features"],
        steps: ["steps"],
      },
      reporting: {
        hierarchical: {
          bufferOutput: false,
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

    await expect(runFeatures({ cwd, mode: "standalone" })).rejects.toThrowError(
      'No feature files found for patterns: "features"'
    );

    expect(createCliRuntimeMock).toHaveBeenCalledTimes(1);
    expect(createCliRuntimeMock).toHaveBeenCalledWith(
      expect.objectContaining({
        reporter: {
          hierarchical: {
            bufferOutput: false,
          },
        },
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
    const stepFile = join(cwd, "steps", "step.ts");

    const loadedConfig: LoadedExecutorConfig = {
      filePath: join(cwd, "autometa.config.ts"),
      config: {} as never,
      resolved: {
        environment: "default",
        config: executorConfig,
      },
    };

    loadExecutorConfigMock.mockResolvedValue(loadedConfig);

    expandFilePatternsMock.mockImplementation(async (patterns: readonly string[]) => {
      if (patterns.some((pattern) => pattern.endsWith(".feature"))) {
        return [featurePath];
      }
      if (patterns.some((pattern) => pattern.includes("steps"))) {
        return [stepFile];
      }
      return [];
    });

    parseGherkinMock.mockReturnValue({
      id: "feature",
      keyword: "Feature",
      language: "en",
      name: "Example",
      tags: [],
      elements: [],
      comments: [],
    });

    const rootScope = {
      id: "root",
      kind: "root",
      name: "root",
      mode: "default",
      tags: [],
      steps: [],
      hooks: [],
      children: [],
      pending: false,
    };

    const basePlan = {
      root: rootScope,
      stepsById: new Map<string, unknown>(),
      hooksById: new Map<string, unknown>(),
      scopesById: new Map([[rootScope.id, rootScope]]),
    };

    const stepsEnvironment = {
      coordinateFeature: vi.fn().mockReturnValue({
        register: vi.fn(),
        config: executorConfig,
      }),
      Given: vi.fn(),
      When: vi.fn(),
      Then: vi.fn(),
      getPlan: vi.fn().mockReturnValue(basePlan),
    };

    cucumberRunnerBuilderMock.mockReturnValue({
      steps: () => stepsEnvironment,
    });

    createCliRuntimeMock.mockReturnValue({
      runtime: {},
      execute: vi.fn().mockResolvedValue(defaultSummary),
    });

    const readFileSpy = vi.spyOn(fs, "readFile").mockResolvedValue("Feature: Example");

    await runFeatures({ cwd, mode: "standalone" });

    expect(createLoggingPluginMock).toHaveBeenCalledTimes(1);
    expect(registerSharedPluginMock).toHaveBeenCalledTimes(1);
    expect(compileModulesMock).toHaveBeenCalledTimes(1);
    expect(compileModulesMock).toHaveBeenCalledWith([stepFile], expect.objectContaining({
      cwd,
      cacheDir,
    }));
    expect(setStepsMock).toHaveBeenCalledWith(stepsEnvironment);
    expect(readFileSpy).toHaveBeenCalledWith(featurePath, "utf8");

    readFileSpy.mockRestore();
  });

  it("loads configuration, hydrates modules, and executes features", async () => {
    const executorConfig: ExecutorConfig = {
      runner: "vitest",
      roots: {
        features: ["features"],
        steps: ["steps"],
        parameterTypes: ["parameter-types"],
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
    const stepFile = join(cwd, "steps", "step.ts");
  const parameterTypesFile = join(cwd, "parameter-types", "bootstrap.ts");
    const supportFile = join(cwd, "support", "bootstrap.ts");

    loadExecutorConfigMock.mockResolvedValue(loadedConfig);

    expandFilePatternsMock.mockImplementation(async (patterns: readonly string[]) => {
      if (patterns.some((pattern) => pattern.endsWith(".feature"))) {
        return [featurePath];
      }
      if (patterns.some((pattern) => pattern.includes("steps"))) {
        return [stepFile, stepFile];
      }
      if (patterns.some((pattern) => pattern.includes("parameter-types"))) {
        return [parameterTypesFile];
      }
      if (patterns.some((pattern) => pattern.includes("support"))) {
        return [supportFile];
      }
      return [];
    });

    const fileContent = "Feature: Example";
    const readFileSpy = vi.spyOn(fs, "readFile").mockResolvedValue(fileContent);

    const feature = {
      id: "feature-id",
      keyword: "Feature",
      language: "en",
      name: "Example",
      tags: [],
      elements: [],
      comments: [],
    };

    parseGherkinMock.mockImplementation(() => ({ ...feature }));

    const registerPlanMock = vi.fn();
    const coordinateFeatureMock = vi
      .fn()
      .mockImplementation((options: { feature: unknown }) => ({
        register: registerPlanMock,
        feature: options.feature,
        adapter: {},
        plan: {},
        config: executorConfig,
      }));

    const rootScope = {
      id: "root",
      kind: "root",
      name: "root",
      mode: "default",
      tags: [],
      steps: [],
      hooks: [],
      children: [],
      pending: false,
    };

    const basePlan = {
      root: rootScope,
      stepsById: new Map<string, unknown>(),
      hooksById: new Map<string, unknown>(),
      scopesById: new Map([[rootScope.id, rootScope]]),
    };

    const stepsEnvironment = {
      coordinateFeature: coordinateFeatureMock,
      Given: vi.fn(),
      When: vi.fn(),
      Then: vi.fn(),
      getPlan: vi.fn().mockReturnValue(basePlan),
    };

    cucumberRunnerBuilderMock.mockReturnValue({
      steps: () => stepsEnvironment,
    });

    const runtime = { label: "runtime" };
    const summary: RuntimeSummary = {
      total: 1,
      passed: 1,
      failed: 0,
      skipped: 0,
      pending: 0,
      durationMs: 25,
      success: true,
      scenarios: [],
    };

    createCliRuntimeMock.mockReturnValue({
      runtime,
      execute: vi.fn().mockResolvedValue(summary),
    });

    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const result = await runFeatures({ cwd, mode: "standalone" });

    expect(result).toEqual(summary);
    expect(cucumberRunnerBuilderMock).toHaveBeenCalledTimes(1);

    expect(expandFilePatternsMock).toHaveBeenCalledTimes(4);
    expect(registerSharedPluginMock).not.toHaveBeenCalled();
    expect(compileModulesMock).toHaveBeenCalledTimes(1);
    expect(compileModulesMock).toHaveBeenCalledWith(
      [parameterTypesFile, supportFile, stepFile],
      expect.objectContaining({ cwd, cacheDir })
    );
    expect(setStepsMock).toHaveBeenCalledWith(stepsEnvironment);

    expect(readFileSpy).toHaveBeenCalledWith(featurePath, "utf8");
    expect(parseGherkinMock).toHaveBeenCalledWith(fileContent);

    expect(coordinateFeatureMock).toHaveBeenCalledWith(
      expect.objectContaining({
        feature: expect.objectContaining({ name: "Example", uri: "features/example.feature" }),
        config: executorConfig,
        runtime,
      })
    );

    expect(registerPlanMock).toHaveBeenCalledWith(runtime);

    const loggedSummary = consoleLogSpy.mock.calls[0]?.[0] as string | undefined;
    expect(typeof loggedSummary).toBe("string");
    // eslint-disable-next-line no-control-regex
    const normalizedSummary = loggedSummary.replace(/\x1B\[[0-9;]*m/g, "");
    expect(normalizedSummary).toContain("Environment: default");
    expect(normalizedSummary).toContain("Total: 1");
    expect(normalizedSummary).toContain("Passed: 1");

    readFileSpy.mockRestore();
    consoleLogSpy.mockRestore();
  });
});
