import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { DiagnosticError } from "@autometa/errors";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { defineConfig } from "../config";

/** A project folder written from a map of relative path to content. */
const write = (root: string, files: Readonly<Record<string, string>>): void => {
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
};

const FEATURE = "Feature: F\n  Scenario: S\n    Given a step\n";

/** The config of a project that places its groups under `src/groups`. */
const configWith = (modules: Record<string, unknown>) =>
  defineConfig({
    default: {
      runner: "vitest" as const,
      roots: { features: ["src/groups"], steps: ["src/groups/**/node.ts"] },
      modules: modules as never,
    },
  });

const caught = (run: () => unknown): DiagnosticError => {
  try {
    run();
  } catch (error) {
    return error as DiagnosticError;
  }
  throw new Error("expected the call to throw");
};

describe("modules.discover (D-174)", () => {
  let dir = "";

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "autometa-discover-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("makes each subfolder a group rooted there, and each subfolder of a group a module", () => {
    write(dir, {
      "src/groups/orders/orders.feature": FEATURE,
      "src/groups/orders/refusals/refusals.feature": FEATURE,
      "src/groups/orders/refunds/node.ts": "export {};\n",
      "src/groups/loyalty/loyalty.feature": FEATURE,
    });

    const { config } = configWith({ discover: "src/groups" }).resolve({ baseDir: dir });

    expect(config.modules?.groups).toEqual({
      loyalty: { root: "src/groups/loyalty", modules: [] },
      orders: { root: "src/groups/orders", modules: ["refunds", "refusals"] },
    });
  });

  it("says which discovered modules have no node file, so they are their parent's with no warning", () => {
    write(dir, {
      "src/groups/shop/node.ts": "export {};\n",
      "src/groups/shop/till/till.steps.ts": "export {};\n",
      "src/groups/shop/refunds/node.ts": "export {};\n",
      "src/groups/shop/refunds/late/late.feature": FEATURE,
      "src/groups/shop/returns/returns.feature": FEATURE,
    });

    const { implicitModules } = configWith({
      discover: "src/groups",
      groups: { store: { root: "src/groups/shop", modules: ["returns"] } },
    }).resolve({ baseDir: dir });

    // `returns` is written in the config, which asks for its node; `refunds` has a node file.
    expect(implicitModules).toEqual(["store/refunds/late", "store/till"]);
  });

  it("names no such module without discover", () => {
    expect(configWith({ groups: { shop: { root: "src/groups/shop", modules: ["till"] } } }).resolve().implicitModules).toBeUndefined();
  });

  it("makes deeper folders submodules, to any depth, and keeps a module whose content is only in a submodule", () => {
    write(dir, {
      "src/groups/shop/billing/refunds/partial/partial.feature": FEATURE,
      "src/groups/shop/billing/invoices.steps.ts": "export {};\n",
      "src/groups/shop/cart/cart.feature": FEATURE,
    });

    const { config } = configWith({ discover: "src/groups" }).resolve({ baseDir: dir });

    expect(config.modules?.groups?.["shop"]).toEqual({
      root: "src/groups/shop",
      modules: [
        { name: "billing", submodules: [{ name: "refunds", submodules: ["partial"] }] },
        "cart",
      ],
    });
  });

  it("ignores folders that start with a dot or an underscore, and node_modules", () => {
    write(dir, {
      "src/groups/api/orders/orders.feature": FEATURE,
      "src/groups/api/.features/hidden.feature": FEATURE,
      "src/groups/api/_shared/shared.steps.ts": "export {};\n",
      "src/groups/api/node_modules/pkg/x.feature": FEATURE,
      "src/groups/.drafts/draft.feature": FEATURE,
      "src/groups/_templates/template.feature": FEATURE,
    });

    const { config } = configWith({ discover: "src/groups" }).resolve({ baseDir: dir });

    expect(config.modules?.groups).toEqual({ api: { root: "src/groups/api", modules: ["orders"] } });
  });

  it("leaves out a folder that holds no feature and no step file anywhere beneath it", () => {
    write(dir, {
      "src/groups/api/orders/orders.feature": FEATURE,
      "src/groups/api/orders/payloads/latte.json": "{}\n",
      "src/groups/api/fixtures/helper.ts": "export {};\n",
      "src/groups/api/fixtures/types.d.ts": "export {};\n",
      "src/groups/api/empty/.gitkeep": "",
      "src/groups/assets/logo.png": "",
    });

    const { config } = configWith({ discover: "src/groups" }).resolve({ baseDir: dir });

    expect(config.modules?.groups).toEqual({ api: { root: "src/groups/api", modules: ["orders"] } });
  });

  it("counts a node file, a .steps file and a .step file as step files", () => {
    write(dir, {
      "src/groups/api/a/node.ts": "export {};\n",
      "src/groups/api/b/b.steps.ts": "export {};\n",
      "src/groups/api/c/c.step.mjs": "export {};\n",
    });

    const { config } = configWith({ discover: "src/groups" }).resolve({ baseDir: dir });

    expect(config.modules?.groups?.["api"]?.modules).toEqual(["a", "b", "c"]);
  });

  it("reads the folder relative to baseDir, and tolerates ./ and a trailing slash", () => {
    write(dir, { "src/groups/api/api.feature": FEATURE });

    const { config } = configWith({ discover: "./src/groups/" }).resolve({ baseDir: dir });

    expect(config.modules?.groups).toEqual({ api: { root: "src/groups/api", modules: [] } });
  });

  it("does not leave `discover` in the resolved config: the groups are all there is", () => {
    write(dir, { "src/groups/api/api.feature": FEATURE });

    const { config } = configWith({ discover: "src/groups", stepScoping: "scoped" }).resolve({ baseDir: dir });

    expect(config.modules).toEqual({
      stepScoping: "scoped",
      groups: { api: { root: "src/groups/api", modules: [] } },
    });
  });

  it("keeps `discover` through an environment profile that does not replace the modules", () => {
    write(dir, { "src/groups/api/api.feature": FEATURE });
    const config = defineConfig({
      default: {
        runner: "vitest" as const,
        roots: { features: ["src/groups"], steps: ["src/groups/**/node.ts"] },
        modules: { discover: "src/groups" },
      },
      environments: { ci: { test: { retries: 1 } } },
    });

    expect(config.resolve({ environment: "ci", baseDir: dir }).config.modules?.groups).toEqual({
      api: { root: "src/groups/api", modules: [] },
    });
  });

  it("accepts a config with no roots when the groups are discovered", () => {
    write(dir, { "src/groups/api/orders/orders.feature": FEATURE });
    const config = defineConfig({
      default: {
        runner: "vitest" as const,
        modules: {
          discover: "src/groups",
          relativeRoots: { features: ["**/*.feature"], steps: ["node.ts"] },
        },
      },
    });

    const { config: resolved } = config.resolve({ baseDir: dir });

    expect(resolved.roots.features).toEqual(["src/groups/api/orders/**/*.feature"]);
  });

  describe("a long run of slashes", () => {
    const SLASHES = "/".repeat(200_000);

    it("in the folder name is read in time proportional to its length", () => {
      write(dir, { "src/groups/api/api.feature": FEATURE });
      const started = Date.now();

      const { config } = configWith({ discover: `src/groups${SLASHES}` }).resolve({ baseDir: dir });

      expect(Date.now() - started).toBeLessThan(1_000);
      expect(config.modules?.groups).toEqual({ api: { root: "src/groups/api", modules: [] } });
    });

    it("in a written module name is merged in time proportional to its length", () => {
      write(dir, { "src/groups/api/orders/orders.feature": FEATURE });
      const started = Date.now();

      const { config } = configWith({
        discover: "src/groups",
        groups: { api: { root: "src/groups/api", modules: [`orders${SLASHES}x`] } },
      }).resolve({ baseDir: dir });

      expect(Date.now() - started).toBeLessThan(1_000);
      expect(config.modules?.groups?.["api"]?.modules).toHaveLength(2);
    });
  });

  describe("with explicit groups", () => {
    beforeEach(() => {
      write(dir, {
        "src/groups/orders/orders.feature": FEATURE,
        "src/groups/orders/refusals/refusals.feature": FEATURE,
        "src/groups/orders/refunds/refunds.feature": FEATURE,
        "src/groups/loyalty/loyalty.feature": FEATURE,
      });
    });

    it("adds an explicit group the folders do not hold, and puts explicit groups first", () => {
      const { config } = configWith({
        discover: "src/groups",
        groups: { legacy: { root: "src/legacy", modules: ["old"] } },
      }).resolve({ baseDir: dir });

      expect(Object.keys(config.modules?.groups ?? {})).toEqual(["legacy", "loyalty", "orders"]);
      expect(config.modules?.groups?.["legacy"]).toEqual({ root: "src/legacy", modules: ["old"] });
    });

    it("lets an explicit group win over a discovered group of the same name", () => {
      const { config } = configWith({
        discover: "src/groups",
        groups: { orders: { root: "src/other/orders", modules: ["special"] } },
      }).resolve({ baseDir: dir });

      expect(config.modules?.groups?.["orders"]).toEqual({ root: "src/other/orders", modules: ["special"] });
    });

    it("lets an explicit group win over the discovered group at the same root, which is how a group is renamed", () => {
      const { config } = configWith({
        discover: "src/groups",
        groups: { ordering: { root: "src/groups/orders", modules: ["refunds"] } },
      }).resolve({ baseDir: dir });

      expect(Object.keys(config.modules?.groups ?? {})).toEqual(["ordering", "loyalty"]);
      expect(config.modules?.groups?.["ordering"]).toEqual({
        root: "src/groups/orders",
        modules: ["refunds", "refusals"],
      });
    });

    it("merges modules of an explicit group at the discovered root: the written module wins by name, the rest are discovered", () => {
      const { config } = configWith({
        discover: "src/groups",
        groups: {
          orders: {
            root: "src/groups/orders",
            modules: [{ name: "refusals", submodules: ["reasons"] }, "drafts"],
          },
        },
      }).resolve({ baseDir: dir });

      expect(config.modules?.groups?.["orders"]).toEqual({
        root: "src/groups/orders",
        modules: [{ name: "refusals", submodules: ["reasons"] }, "drafts", "refunds"],
      });
    });

    it("lets a written module replace a discovered module of the same name, submodules included", () => {
      write(dir, { "src/groups/orders/refusals/reasons/reasons.feature": FEATURE });

      const { config } = configWith({
        discover: "src/groups",
        groups: { orders: { root: "src/groups/orders", modules: ["refusals"] } },
      }).resolve({ baseDir: dir });

      expect(config.modules?.groups?.["orders"]?.modules).toEqual(["refusals", "refunds"]);
    });

    it("opts a discovered group out of module discovery with `modules: []`", () => {
      const { config } = configWith({
        discover: "src/groups",
        groups: { orders: { root: "src/groups/orders", modules: [] } },
      }).resolve({ baseDir: dir });

      expect(config.modules?.groups?.["orders"]).toEqual({ root: "src/groups/orders", modules: [] });
      expect(config.modules?.groups?.["loyalty"]).toEqual({ root: "src/groups/loyalty", modules: [] });
    });

    it("puts an explicit group that wins on a name clash with the explicit groups, before the rest", () => {
      const { config } = configWith({
        discover: "src/groups",
        groups: { orders: { root: "src/groups/orders", modules: ["refusals"] } },
      }).resolve({ baseDir: dir });

      expect(Object.keys(config.modules?.groups ?? {})).toEqual(["orders", "loyalty"]);
    });
  });

  describe("-g and -m", () => {
    it("select discovered groups and modules as declared ones", () => {
      write(dir, {
        "src/groups/orders/refusals/refusals.feature": FEATURE,
        "src/groups/loyalty/loyalty.feature": FEATURE,
      });
      const config = defineConfig({
        default: {
          runner: "vitest" as const,
          roots: { features: [], steps: [] },
          modules: {
            discover: "src/groups",
            relativeRoots: { features: ["**/*.feature"] },
          },
        },
      });

      expect(config.resolve({ baseDir: dir, groups: ["orders"] }).config.roots.features).toEqual([
        "src/groups/orders/refusals/**/*.feature",
      ]);
      expect(config.resolve({ baseDir: dir, modules: ["orders/refusals"] }).config.roots.features).toEqual([
        "src/groups/orders/refusals/**/*.feature",
      ]);
    });

    it("name the groups that were discovered when one does not exist", () => {
      write(dir, { "src/groups/orders/refusals/refusals.feature": FEATURE });
      const config = defineConfig({
        default: {
          runner: "vitest" as const,
          roots: { features: [], steps: [] },
          modules: { discover: "src/groups", relativeRoots: { features: ["**/*.feature"] } },
        },
      });

      expect(() => config.resolve({ baseDir: dir, groups: ["nope"] })).toThrow(/Available groups: orders/);
    });
  });

  describe("AM1025: a folder that cannot be discovered", () => {
    it("names the folder when it does not exist", () => {
      const error = caught(() => configWith({ discover: "src/groups" }).resolve({ baseDir: dir }));

      expect(error).toBeInstanceOf(DiagnosticError);
      expect(error.code).toBe("AM1025");
      expect(error.exitCode).toBe(2);
      expect(error.detail).toContain('"src/groups"');
      expect(error.detail).toContain("does not exist");
    });

    it("names the folder when it is a file", () => {
      write(dir, { "src/groups": "not a folder\n" });

      const error = caught(() => configWith({ discover: "src/groups" }).resolve({ baseDir: dir }));

      expect(error.code).toBe("AM1025");
      expect(error.detail).toContain("is not a folder");
    });

    it("says what is missing when resolve is not told the config's folder", () => {
      const error = caught(() => configWith({ discover: "src/groups" }).resolve());

      expect(error.code).toBe("AM1025");
      expect(error.detail).toContain("baseDir");
    });

    it("does not need the folder when discover is not used", () => {
      const config = defineConfig({
        default: { runner: "vitest" as const, roots: { features: ["features"], steps: ["steps"] } },
      });

      expect(() => config.resolve()).not.toThrow();
    });
  });
});
