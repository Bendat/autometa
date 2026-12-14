import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { PreflightError } from "../preflight";

import { runFeatures } from "./run";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-groups-modules");

const environmentKeys = [
  "AUTOMETA_MANIFEST",
  "AUTOMETA_ENVIRONMENT",
  "AUTOMETA_TAGS",
  "CUCUMBER_FILTER_TAGS",
  "AUTOMETA_CONFIG",
  "AUTOMETA_DRY_RUN",
  "AUTOMETA_PREFLIGHT",
  "AUTOMETA_GROUPS_TRACE",
];

describe("autometa run -g / -m on suite-tree configs without relativeRoots", () => {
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
    for (const key of [...environmentKeys, "AUTOMETA_CACHE_DIR"]) {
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

  const scaffoldTreeProject = (): void => {
    const files: Record<string, string> = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["src/features", "src/groups"],
      steps: ["src/suite.ts", "src/groups/**/node.ts"],
    },
    modules: {
      stepScoping: "scoped",
      hoistedFeatures: { scope: "tag", strict: true },
      groups: {
        api: { root: "src/groups/api", modules: ["orders", "bills"] },
        counter: { root: "src/groups/counter", modules: [] },
      },
    },
  },
});
`,
      "src/suite.ts": `import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
root.Given("a shared root step", () => undefined);
`,
      "src/groups/api/node.ts": `import { root } from "../../suite";

export const api = root.group("api");
`,
      "src/groups/api/orders/node.ts": `import { api } from "../node";

export const orders = api.module("orders");
orders.Given("an order is ready", () => undefined);
`,
      "src/groups/api/bills/node.ts": `import { api } from "../node";

export const bills = api.module("bills");
bills.Given("a bill is settled", () => undefined);
`,
      "src/groups/counter/node.ts": `import { root } from "../../suite";

export const counter = root.group("counter");
counter.Given("the counter is open", () => undefined);
`,
      "src/features/root.feature": `Feature: Root behavior
  Scenario: Root scenario runs without module filter
    Given a shared root step
`,
      "src/features/hoisted.feature": `@scope(api:orders)
Feature: Hoisted order behavior
  Scenario: Hoisted scenario runs under -m orders
    Given an order is ready
`,
      "src/groups/api/orders/orders.feature": `Feature: Orders module
  Scenario: Order scenario
    Given an order is ready
`,
      "src/groups/api/bills/bills.feature": `Feature: Bills module
  Scenario: Bill scenario
    Given a bill is settled
`,
      "src/groups/counter/counter.feature": `Feature: Counter group without submodules
  Scenario: Counter group scenario
    Given the counter is open
`,
    };

    for (const [rel, content] of Object.entries(files)) {
      const target = join(dir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
  };

  it("narrows standalone runs with -g and -m (including hoisted @scope tags and empty-module groups)", async () => {
    scaffoldTreeProject();

    const byModule = await runFeatures({ cwd: dir, mode: "standalone", modules: ["orders"] });
    expect(byModule.success).toBe(true);
    expect(byModule.total).toBe(2); // orders.feature + hoisted.feature (@scope(api:orders))

    const byGroupApi = await runFeatures({ cwd: dir, mode: "standalone", groups: ["api"] });
    expect(byGroupApi.success).toBe(true);
    expect(byGroupApi.total).toBe(3); // orders + bills + hoisted

    const byEmptyModuleGroup = await runFeatures({ cwd: dir, mode: "standalone", groups: ["counter"] });
    expect(byEmptyModuleGroup.success).toBe(true);
    expect(byEmptyModuleGroup.total).toBe(1); // counter.feature only

    const withoutPreflight = await runFeatures({
      cwd: dir,
      mode: "standalone",
      preflight: false,
      groups: ["counter"],
    });
    expect(withoutPreflight.success).toBe(true);
    expect(withoutPreflight.total).toBe(1);
  }, 60_000);

  it("reports AM1201/AM1202 with exit code 2 for unknown -g or -m both with and without preflight", async () => {
    scaffoldTreeProject();

    await expect(
      runFeatures({ cwd: dir, mode: "standalone", groups: ["missing-group"] })
    ).rejects.toMatchObject({ code: "AM1201", exitCode: 2 });

    await expect(
      runFeatures({ cwd: dir, mode: "standalone", preflight: false, groups: ["missing-group"] })
    ).rejects.toMatchObject({ code: "AM1201", exitCode: 2 });

    await expect(
      runFeatures({ cwd: dir, mode: "standalone", modules: ["missing-module"] })
    ).rejects.toSatisfy((error: unknown) => {
      return (error instanceof PreflightError || (error as { code?: string }).code === "AM1202") && (error as { exitCode?: number }).exitCode === 2;
    });
  }, 60_000);

  it("excludes hoisted @scope features when modules.relativeRoots.features is configured unless passed explicitly", async () => {
    const files: Record<string, string> = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["src/features"],
      steps: ["src/suite.ts", "src/groups/**/node.ts"],
    },
    modules: {
      stepScoping: "scoped",
      relativeRoots: {
        features: [".features/**/*.feature"],
      },
      groups: {
        backoffice: { root: "src/groups/backoffice", modules: ["reports"] },
      },
    },
  },
});
`,
      "src/suite.ts": `import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
`,
      "src/groups/backoffice/node.ts": `import { root } from "../../suite";

export const backoffice = root.group("backoffice");
`,
      "src/groups/backoffice/reports/node.ts": `import { backoffice } from "../node";

export const reports = backoffice.module("reports");
reports.Given("a report is ready", () => undefined);
`,
      "src/groups/backoffice/reports/.features/reports.feature": `Feature: Reports module
  Scenario: Report scenario
    Given a report is ready
`,
      "src/features/hoisted.feature": `@scope(backoffice:reports)
Feature: Hoisted report
  Scenario: Hoisted report scenario
    Given a report is ready
`,
    };

    for (const [rel, content] of Object.entries(files)) {
      const target = join(dir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }

    const narrowed = await runFeatures({
      cwd: dir,
      mode: "standalone",
      groups: ["backoffice"],
      modules: ["reports"],
    });
    expect(narrowed.success).toBe(true);
    expect(narrowed.total).toBe(1);
    expect(narrowed.scenarios[0]?.name).toBe("Report scenario");

    const explicit = await runFeatures({
      cwd: dir,
      mode: "standalone",
      groups: ["backoffice"],
      modules: ["reports"],
      patterns: ["src/features/hoisted.feature"],
    });
    expect(explicit.success).toBe(true);
    expect(explicit.total).toBe(1);
    expect(explicit.scenarios[0]?.name).toBe("Hoisted report scenario");
  }, 60_000);
});
