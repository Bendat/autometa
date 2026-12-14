import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { loadProject, resolveLoadedProject } from "../load";
import { resetTreeRegistry } from "../tree";

import { linkWorkspacePackages } from "./workspace-links";

// D-174: `modules.discover` is the groups a config would have written out. Every plan question
// (groups, modules, which node a feature is on, which steps a node sees) is asked of two projects
// that hold the same files, one configured with `discover` and one with the groups written out.

const scratch = resolve(__dirname, "..", "..", ".conformance");
let base: string;

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  linkWorkspacePackages(scratch, ["suite-tree"]);
  base = mkdtempSync(join(scratch, "discover-groups-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

afterEach(() => {
  resetTreeRegistry();
});

const configWith = (modules: string): string => `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features", "groups"], steps: ["suite.ts", "groups/**/node.ts", "groups/**/*.steps.ts"] },
    modules: {
      stepScoping: "scoped",
      hoistedFeatures: { scope: "tag", strict: true },
${modules}
    },
  },
});
`;

const DISCOVER = `      discover: "groups",`;

// The same groups, written out. `shop` has a nested module; `kiosk` has none; `support` and `payloads` hold no feature
// and no step file, so they are no modules.
const WRITTEN = `      groups: {
        kiosk: { root: "groups/kiosk", modules: [] },
        shop: { root: "groups/shop", modules: [{ name: "billing", submodules: ["refunds"] }, "returns"] },
      },`;

const FILES: Readonly<Record<string, string>> = {
  "suite.ts": `import { defineSuite } from "@autometa/suite-tree";

export const root = defineSuite({});
root.Given("the till is on", () => {});
`,
  "groups/shop/node.ts": `import { root } from "../../suite";

export const shop = root.group("shop", {});
shop.Given("a shopper arrives", () => {});
`,
  "groups/shop/shop.feature": `Feature: Shop
  Scenario: Arrival
    Given the till is on
    And a shopper arrives
`,
  "groups/shop/returns/node.ts": `import { shop } from "../node";

export const returns = shop.module("returns");
returns.Given("a return is requested", () => {});
`,
  "groups/shop/returns/returns.feature": `Feature: Returns
  Scenario: A return
    Given a shopper arrives
    And a return is requested
`,
  "groups/shop/billing/node.ts": `import { shop } from "../node";

export const billing = shop.module("billing");
billing.Given("a bill is open", () => {});
`,
  "groups/shop/billing/refunds/node.ts": `import { billing } from "../node";

export const refunds = billing.module("refunds");
refunds.Given("a refund is due", () => {});
`,
  "groups/shop/billing/refunds/refunds.feature": `Feature: Refunds
  Scenario: A refund
    Given a bill is open
    And a refund is due
`,
  "groups/shop/support/helpers.ts": `export const helper = 1;\n`,
  "groups/shop/returns/payloads/latte.json": `{}\n`,
  "groups/kiosk/node.ts": `import { root } from "../../suite";

export const kiosk = root.group("kiosk");
kiosk.Given("a kiosk is idle", () => {});
`,
  "groups/kiosk/kiosk.feature": `Feature: Kiosk
  Scenario: Idle
    Given a kiosk is idle
`,
  "features/hoisted.feature": `@scope(shop:returns)
Feature: Hoisted
  Scenario: Hoisted onto returns
    Given a return is requested
`,
};

let counter = 0;
const project = (modules: string): string => {
  counter += 1;
  const dir = join(base, `project-${counter}`);
  for (const [path, content] of Object.entries({ ...FILES, "autometa.config.ts": configWith(modules) })) {
    const target = join(dir, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
  return dir;
};

/**
 * The value with the project's folder replaced by `<project>` in every string, in its native form and in its forward-slash
 * form. It works on the values, not on their JSON text: JSON escapes a Windows backslash as two, so a folder never matches there.
 */
const withoutFolder = (value: unknown, dir: string): unknown => {
  const forms = [...new Set([dir, dir.replace(/\\/gu, "/")])].sort((a, b) => b.length - a.length);
  const replace = (text: string): string => forms.reduce((out, form) => out.split(form).join("<project>"), text);
  const walk = (node: unknown): unknown => {
    if (typeof node === "string") return replace(node);
    if (Array.isArray(node)) return node.map(walk);
    if (node !== null && typeof node === "object") {
      return Object.fromEntries(Object.entries(node).map(([key, inner]) => [replace(key), walk(inner)]));
    }
    return node;
  };
  return walk(value);
};

const planOf = async (dir: string, selection: { groups?: string[]; modules?: string[] } = {}) => {
  const loaded = await loadProject({ cwd: dir, env: { ...process.env, AUTOMETA_ENVIRONMENT: undefined }, definitions: true, ...selection });
  resetTreeRegistry();
  const model = JSON.parse(JSON.stringify(resolveLoadedProject(loaded, selection))) as unknown;
  // Nothing in the plan may differ but the folder the project sits in, the hash of the config file's own text (the two
  // configs are written differently) and the revision that is derived from it.
  const plan = withoutFolder(model, dir) as { config: { hash?: string }; rev?: string } & Record<string, unknown>;
  delete plan.config.hash;
  delete plan.rev;
  return plan;
};

describe("withoutFolder", () => {
  it("replaces a Windows folder in its backslash and forward-slash forms, in values and keys", () => {
    const dir = "C:\\Users\\RUNNER~1\\project-1";
    const plan = withoutFolder(
      { path: `${dir}\\autometa.config.ts`, uri: "C:/Users/RUNNER~1/project-1/groups/a.feature", list: [dir], [`${dir}\\k`]: 1, n: 2 },
      dir
    );

    expect(plan).toEqual({
      path: "<project>\\autometa.config.ts",
      uri: "<project>/groups/a.feature",
      list: ["<project>"],
      "<project>\\k": 1,
      n: 2,
    });
  });
});

describe("a config with modules.discover and the same groups written out", () => {
  it("produce the same plan: groups, modules, the node of each feature, and the steps each node sees", async () => {
    const discovered = await planOf(project(DISCOVER));
    const written = await planOf(project(WRITTEN));

    expect(discovered).toEqual(written);
    expect(discovered["diagnostics"]).toEqual([]);

    const nodes = Object.values((discovered["nodes"] ?? {}) as Record<string, { id?: string }>).map((node) => node.id ?? "");
    expect(nodes).toEqual(expect.arrayContaining(["kiosk", "shop", "shop/returns", "shop/billing", "shop/billing/refunds"]));
    expect(nodes).not.toContain("shop/support");
    expect(JSON.stringify(discovered)).not.toContain("payloads");
  }, 60_000);

  it("produce the same plan for -g and -m", async () => {
    const discoveredDir = project(DISCOVER);
    const writtenDir = project(WRITTEN);

    for (const selection of [{ groups: ["shop"] }, { groups: ["kiosk"] }, { modules: ["returns"] }, { modules: ["shop/billing/refunds"] }]) {
      expect(await planOf(discoveredDir, selection)).toEqual(await planOf(writtenDir, selection));
    }
  }, 60_000);

  it("place a feature on the module of its folder, and a @scope feature on its module", async () => {
    const plan = (await planOf(project(DISCOVER))) as { features?: Record<string, { uri: string; node: string }> };
    const nodeOf = Object.fromEntries(Object.values(plan.features ?? {}).map((feature) => [feature.uri, feature.node]));

    expect(nodeOf).toMatchObject({
      "groups/shop/shop.feature": "shop",
      "groups/shop/returns/returns.feature": "shop/returns",
      "groups/shop/billing/refunds/refunds.feature": "shop/billing/refunds",
      "groups/kiosk/kiosk.feature": "kiosk",
      "features/hoisted.feature": "shop/returns",
    });
  }, 60_000);
});
