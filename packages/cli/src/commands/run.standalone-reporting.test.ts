import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runFeatures } from "./run";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-standalone-reporting");

const environmentKeys = [
  "AUTOMETA_MANIFEST",
  "AUTOMETA_ENVIRONMENT",
  "AUTOMETA_TAGS",
  "CUCUMBER_FILTER_TAGS",
  "AUTOMETA_CONFIG",
  "AUTOMETA_DRY_RUN",
  "AUTOMETA_PREFLIGHT",
  "PROBE_MISSING",
];

/**
 * What `autometa run --standalone` prints for a suite-tree project and how it counts the scenarios:
 * where each scenario is filed, what a failure shows, and how a skipped scenario is reported. The
 * project is written to a scratch folder and run in this process, the way `run.groups-modules.test.ts` does.
 */
describe("the standalone reporter on a suite-tree project", () => {
  const saved: Record<string, string | undefined> = {};
  let dir = "";
  let counter = 0;
  let printed: string[] = [];

  beforeAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
    mkdirSync(workRoot, { recursive: true });
  });

  afterAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
  });

  beforeEach(() => {
    for (const key of [...environmentKeys, "AUTOMETA_CACHE_DIR"]) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
    dir = join(workRoot, `project-${++counter}`);
    mkdirSync(dir, { recursive: true });
    process.env.AUTOMETA_CACHE_DIR = join(dir, ".cache");
    printed = [];
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      printed.push(stripVTControlCharacters(args.map(String).join(" ")));
    });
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

  const scaffold = (files: Record<string, string>): void => {
    const all: Record<string, string> = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["src/features", "src/groups"], steps: ["src/suite.ts", "src/groups/**/node.ts"] },
    modules: {
      stepScoping: "scoped",
      hoistedFeatures: { scope: "tag", strict: true },
      groups: { gated: { root: "src/groups/gated", modules: [] } },
    },
  },
});
`,
      "src/suite.ts": `import { defineEnv, defineSuite, e } from "@autometa/core";

export const root = defineSuite({ env: defineEnv({ PROBE_MISSING: e.string().optional() }) });
root.Given("a step that passes", () => undefined);
root.Given("a step that fails", () => {
  throw new Error("the apples ran out");
});
root.Given("a step that skips itself", ({ skip }: { skip: (reason: string) => never }) => {
  skip("not today");
});
`,
      "src/groups/gated/node.ts": `import { root } from "../../suite";

// PROBE_MISSING is never set, so every scenario of the group is skipped before it starts.
export const gated = root.group("gated", { requires: ["PROBE_MISSING"] });
`,
      ...files,
    };
    for (const [rel, content] of Object.entries(all)) {
      const target = join(dir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
  };

  /** The lines the reporter printed for scenarios, without the timings. */
  const outline = (): string[] =>
    printed
      .flatMap((entry) => entry.split("\n"))
      .map((line) => line.replace(/ \(\d+(\.\d+)? (ms|s)\)$/u, "").trimEnd())
      .filter((line) => line.length > 0);

  it("files each scenario under its own feature and shows the failure of the one that failed", async () => {
    scaffold({
      "src/features/apples.feature": `Feature: Apples
  Scenario: count
    Given a step that fails
`,
      "src/features/pears.feature": `Feature: Pears
  Scenario: count
    Given a step that passes
`,
    });

    const summary = await runFeatures({ cwd: dir, mode: "standalone" });

    expect(summary.success).toBe(false);
    expect([summary.total, summary.passed, summary.failed]).toEqual([2, 1, 1]);
    const lines = outline();
    const apples = lines.indexOf("Feature: Apples");
    const pears = lines.indexOf("Feature: Pears");
    expect(apples).toBeGreaterThanOrEqual(0);
    expect(pears).toBeGreaterThan(apples);
    expect(lines[apples + 1]).toBe("  ✗ Scenario: count");
    expect(lines.slice(apples, pears).join("\n")).toContain("the apples ran out");
    expect(lines[pears + 1]).toBe("  ✓ Scenario: count");
  }, 60_000);
});
