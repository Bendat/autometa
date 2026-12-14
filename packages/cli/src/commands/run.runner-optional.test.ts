import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runFeatures } from "./run";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-runner-optional");

const environmentKeys = [
  "AUTOMETA_MANIFEST",
  "AUTOMETA_ENVIRONMENT",
  "AUTOMETA_TAGS",
  "CUCUMBER_FILTER_TAGS",
  "AUTOMETA_CONFIG",
  "AUTOMETA_DRY_RUN",
  "AUTOMETA_PREFLIGHT",
  "AUTOMETA_CACHE_DIR",
];

/**
 * `runner` is optional in the config (D-160): with none, or with `"standalone"`, `autometa run` uses the built-in runtime,
 * as `--standalone` does, and starts no Vitest, Jest or Playwright process, even in a project that has their config files.
 * The project is written to a scratch folder and run in this process, with no `mode`, as the command runs it.
 */
describe("autometa run, when the config's runner is absent or standalone", () => {
  const saved: Record<string, string | undefined> = {};
  let dir = "";
  let counter = 0;

  beforeAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
    mkdirSync(workRoot, { recursive: true });
  });

  afterAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
  });

  beforeEach(() => {
    for (const key of environmentKeys) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
    dir = join(workRoot, `project-${++counter}`);
    mkdirSync(dir, { recursive: true });
    process.env.AUTOMETA_CACHE_DIR = join(dir, ".cache");
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  const scaffold = (defaultBlock: string, extra: Record<string, string> = {}): void => {
    const files: Record<string, string> = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { ${defaultBlock}roots: { features: ["src/features"], steps: ["src/suite.ts"] } },
});
`,
      "src/suite.ts": `import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
root.Given("a step that passes", () => undefined);
`,
      "src/features/one.feature": `Feature: One
  Scenario: fine
    Given a step that passes
`,
      ...extra,
    };
    for (const [rel, content] of Object.entries(files)) {
      const target = join(dir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
  };

  it("runs the built-in runtime for a config with no runner", async () => {
    scaffold("");

    const summary = await runFeatures({ cwd: dir });

    expect(summary.success).toBe(true);
    expect(summary).toMatchObject({ total: 1, passed: 1, failed: 0 });
    expect(summary.exitCode).toBeUndefined();
  }, 60_000);

  it("runs the built-in runtime for runner: \"standalone\"", async () => {
    scaffold('runner: "standalone", ');

    const summary = await runFeatures({ cwd: dir });

    expect(summary).toMatchObject({ success: true, total: 1, passed: 1 });
    expect(summary.exitCode).toBeUndefined();
  }, 60_000);

  it("does not start a host that only has a config file in the project, when the config names none", async () => {
    scaffold("", { "vitest.config.ts": "throw new Error('Vitest must not start');\n" });

    const summary = await runFeatures({ cwd: dir });

    expect(summary).toMatchObject({ success: true, total: 1, passed: 1 });
    expect(summary.exitCode).toBeUndefined();
  }, 60_000);
});
