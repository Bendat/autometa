import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runFeatures } from "./run";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-discover");

const environmentKeys = [
  "AUTOMETA_MANIFEST",
  "AUTOMETA_ENVIRONMENT",
  "AUTOMETA_TAGS",
  "CUCUMBER_FILTER_TAGS",
  "AUTOMETA_CONFIG",
  "AUTOMETA_DRY_RUN",
  "AUTOMETA_PREFLIGHT",
];

/** The config of a project whose groups are the folders of src/groups (D-174), or the same groups written out. */
const configWith = (modules: string): string => `import { defineConfig } from "@autometa/config";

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
${modules}
    },
  },
});
`;

const DISCOVER = `      discover: "src/groups",`;
const WRITTEN = `      groups: {
        api: { root: "src/groups/api", modules: ["bills", "orders"] },
        counter: { root: "src/groups/counter", modules: [] },
      },`;

const TREE: Record<string, string> = {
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
  Scenario: Root scenario
    Given a shared root step
`,
  "src/features/hoisted.feature": `@scope(api:orders)
Feature: Hoisted order behavior
  Scenario: Hoisted scenario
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
  "src/groups/counter/counter.feature": `Feature: Counter group
  Scenario: Counter scenario
    Given the counter is open
`,
};

describe("autometa run with modules.discover (D-174)", () => {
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

  const scaffold = (modules: string, extra: Record<string, string> = {}): void => {
    const files = { ...TREE, "autometa.config.ts": configWith(modules), ...extra };
    for (const [rel, content] of Object.entries(files)) {
      const target = join(dir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
  };

  const names = (result: Awaited<ReturnType<typeof runFeatures>>): string[] => result.scenarios.map((scenario) => scenario.name).sort();

  it("runs the discovered groups and modules, and narrows them with -g and -m, as declared ones", async () => {
    scaffold(DISCOVER);

    const all = await runFeatures({ cwd: dir, mode: "standalone" });
    expect(all.success).toBe(true);
    expect(names(all)).toEqual(["Bill scenario", "Counter scenario", "Hoisted scenario", "Order scenario", "Root scenario"]);

    const byModule = await runFeatures({ cwd: dir, mode: "standalone", modules: ["orders"] });
    expect(names(byModule)).toEqual(["Hoisted scenario", "Order scenario"]);

    const byGroup = await runFeatures({ cwd: dir, mode: "standalone", groups: ["api"] });
    expect(names(byGroup)).toEqual(["Bill scenario", "Hoisted scenario", "Order scenario"]);

    const byEmptyModuleGroup = await runFeatures({ cwd: dir, mode: "standalone", groups: ["counter"] });
    expect(names(byEmptyModuleGroup)).toEqual(["Counter scenario"]);
  }, 120_000);

  it("runs the same scenarios as the groups written out", async () => {
    scaffold(DISCOVER);
    const discovered = await runFeatures({ cwd: dir, mode: "standalone", groups: ["api"] });

    dir = join(workRoot, `project-${++counter}`);
    process.env.AUTOMETA_CACHE_DIR = join(dir, ".cache");
    scaffold(WRITTEN);
    const written = await runFeatures({ cwd: dir, mode: "standalone", groups: ["api"] });

    expect(names(discovered)).toEqual(names(written));
    expect(discovered.total).toBe(written.total);
  }, 120_000);

  it("rejects an unknown -g with AM1201 and the groups it knows", async () => {
    scaffold(DISCOVER);

    await expect(runFeatures({ cwd: dir, mode: "standalone", groups: ["nope"] })).rejects.toMatchObject({ code: "AM1201", exitCode: 2 });
  }, 120_000);

  it("names a discover folder that does not exist (AM1025, exit code 2)", async () => {
    scaffold(`      discover: "src/nowhere",`);

    await expect(runFeatures({ cwd: dir, mode: "standalone" })).rejects.toMatchObject({ code: "AM1025", exitCode: 2 });
  }, 120_000);

  // PF-11: with groups written out, a group the tree declares and the config does not stops the run, whatever -g selects.
  // The error names the folder and says what would declare every group folder at once.
  it("explicit groups: a group the tree declares and the config does not is AM2504, naming its folder and modules.discover", async () => {
    scaffold(`      groups: { api: { root: "src/groups/api", modules: ["bills", "orders"] } },`);

    const error = await runFeatures({ cwd: dir, mode: "standalone", groups: ["api"] }).then(
      () => undefined,
      (caught: unknown) => caught as { code?: string; message: string }
    );
    expect(error?.code).toBe("AM2504");
    expect(error?.message).toContain('group "counter"');
    expect(error?.message).toContain("src/groups/counter");
    expect(error?.message).toContain('modules.discover to the folder that holds the groups ("src/groups")');
  }, 120_000);
});
