import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { verifyProject } from "./verify";

/**
 * `verify`'s bind stage on a suite-tree project: a parameter type a node declares converts the arguments the features give,
 * with the parameter types of the feature's own node, and a transformer that throws is AM2110 at the feature line.
 */
const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = join(packageDir, ".conformance", "verify-tree-bind");

const FILES: Record<string, string> = {
  "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["steps/root.steps.ts"] } },
});
`,
  "steps/root.steps.ts": `import { defineParameterType, defineSuite } from "@autometa/autometa";

const size = defineParameterType({
  name: "size",
  regexp: /[a-z]+/,
  transformer(text) {
    if (!["small", "large"].includes(text)) {
      throw new Error(\`"\${text}" is not a size\`);
    }
    return text;
  },
});

// Reads the world, which a tree transformer never has (D-100 1.3): it throws on first use, in verify as in a run.
const tier = defineParameterType({
  name: "tier",
  regexp: /[a-z]+/,
  transformer(this: { app: { tiers: Record<string, number> } }, text) {
    return this.app.tiers[text];
  },
});

export const root = defineSuite({ parameterTypes: [size, tier] });
export const { Given } = root;

Given("a {size} coffee", () => undefined);
Given("a {tier} refill", () => undefined);
`,
  "features/coffee.feature": `Feature: Coffee

  Scenario: A size that converts
    Given a large coffee

  Scenario: A size that does not
    Given a huge coffee

  Scenario: A transformer that needs the world
    Given a gold refill
`,
};

let base: string;

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  base = mkdtempSync(join(scratch, "case-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

const write = (files: Record<string, string>): string => {
  for (const [path, content] of Object.entries(files)) {
    const target = join(base, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
  return base;
};

describe("verify: parameter types on a suite-tree project", () => {
  it("fails the bind stage with AM2110 for the step whose argument does not convert, at the feature line", async () => {
    const env = { ...process.env };
    delete env.AUTOMETA_ENVIRONMENT;
    const { report } = await verifyProject({ cwd: write(FILES), env, allStages: true });

    expect(report.stages.map((stage) => [stage.name, "skipped" in stage ? stage.skipped : stage.ok ? "ok" : "failed"])).toEqual([
      ["parse", "ok"],
      ["resolve", "ok"],
      ["bind", "failed"],
    ]);
    expect(report.diagnostics.map((entry) => [entry.code, entry.location?.file, entry.location?.line])).toEqual([
      ["AM2110", "features/coffee.feature", 7],
      ["AM2110", "features/coffee.feature", 10],
    ]);
    expect(report.diagnostics[0]?.message).toContain('"huge" is not a size');
    expect(report.exitCode).toBe(4);
  });

  it("fails a transformer that reads the world, as the run does, and still converts a pure one", async () => {
    const env = { ...process.env };
    delete env.AUTOMETA_ENVIRONMENT;
    const { report } = await verifyProject({ cwd: write(FILES), env, allStages: true });

    expect(report.diagnostics.map((entry) => [entry.code, entry.location?.line])).toEqual([
      ["AM2110", 7],
      ["AM2110", 10],
    ]);
  });

  it("converts a global-scoped step on a sibling node with the owner's parameter type, not the feature node's", async () => {
    const files: Record<string, string> = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["groups"], steps: ["steps/root.steps.ts", "groups/**/node.ts"] },
    modules: { stepScoping: "global", groups: { a: { root: "groups/a", modules: [] }, b: { root: "groups/b", modules: [] } } },
  },
});
`,
      "steps/root.steps.ts": `import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
`,
      "groups/a/node.ts": `import { defineParameterType } from "@autometa/autometa";
import { root } from "../../steps/root.steps";

// The feature's own node: this transformer rejects everything.
const drinkSize = defineParameterType({ name: "drinkSize", regexp: /[a-z]+/, transformer: (text) => { throw new Error(\`a rejects \${text}\`); } });
export const a = root.group("a", { parameterTypes: [drinkSize] });
`,
      "groups/b/node.ts": `import { defineParameterType } from "@autometa/autometa";
import { root } from "../../steps/root.steps";

const drinkSize = defineParameterType({ name: "drinkSize", regexp: /[a-z]+/, transformer: (text) => text });
export const b = root.group("b", { parameterTypes: [drinkSize] });
b.Given("a {drinkSize} drink", () => undefined);
`,
      "groups/a/a.feature": `Feature: A

  Scenario: Uses the step B owns
    Given a tall drink
`,
    };
    const dir = join(base, "global-owner");
    for (const [path, content] of Object.entries(files)) {
      const target = join(dir, ...path.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
    const env = { ...process.env };
    delete env.AUTOMETA_ENVIRONMENT;
    const { report } = await verifyProject({ cwd: dir, env, allStages: true });

    expect(report.diagnostics.filter((entry) => entry.severity === "error")).toEqual([]);
    expect(report.exitCode).toBe(0);
  });

  describe("an off-chain step's expression is matched with its owner's parameter types", () => {
    const project = (name: string, line: string): string => {
      const files: Record<string, string> = {
        "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["groups"], steps: ["steps/root.steps.ts", "groups/**/node.ts"] },
    modules: { stepScoping: "global", groups: { a: { root: "groups/a", modules: [] }, b: { root: "groups/b", modules: [] } } },
  },
});
`,
        "steps/root.steps.ts": `import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
`,
        "groups/a/node.ts": `import { defineParameterType } from "@autometa/autometa";
import { root } from "../../steps/root.steps";

const drinkSize = defineParameterType({ name: "drinkSize", regexp: /small|large/, transformer: (text) => text });
export const a = root.group("a", { parameterTypes: [drinkSize] });
`,
        "groups/b/node.ts": `import { defineParameterType } from "@autometa/autometa";
import { root } from "../../steps/root.steps";

const drinkSize = defineParameterType({ name: "drinkSize", regexp: /tiny|huge/, transformer: (text) => { throw new Error(\`b rejects \${text}\`); } });
export const b = root.group("b", { parameterTypes: [drinkSize] });
b.Given("I order a {drinkSize} coffee", () => undefined);
`,
        "groups/a/a.feature": `Feature: A

  Scenario: Orders
    Given ${line}
`,
      };
      const dir = join(base, name);
      for (const [path, content] of Object.entries(files)) {
        const target = join(dir, ...path.split("/"));
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, content, "utf8");
      }
      return dir;
    };
    const verify = async (dir: string) => {
      const env = { ...process.env };
      delete env.AUTOMETA_ENVIRONMENT;
      return (await verifyProject({ cwd: dir, env, allStages: true })).report;
    };

    it("binds a line only the owner's type matches, and converts it with the owner's transformer", async () => {
      const report = await verify(project("expr-owner", "I order a tiny coffee"));

      expect(report.diagnostics.map((entry) => [entry.code, entry.location?.line])).toEqual([["AM2110", 4]]);
      expect(report.diagnostics[0]?.message).toContain("b rejects tiny");
    });

    it("does not bind a line only the feature's own type matches", async () => {
      const report = await verify(project("expr-feature", "I order a small coffee"));

      expect(report.diagnostics.map((entry) => entry.code)).toContain("AM2101");
    });
  });

  it("converts an outline row with the definition the plan bound, not the deepest node that matches", async () => {
    const files: Record<string, string> = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps/root.steps.ts", "groups/**/node.ts"] },
    modules: { stepScoping: "global", groups: { shop: { root: "groups/shop", modules: [] } } },
  },
});
`,
      "steps/root.steps.ts": `import { defineParameterType, defineSuite } from "@autometa/autometa";

const size = defineParameterType({ name: "size", regexp: /small|large/, transformer: (text) => text });
export const root = defineSuite({ parameterTypes: [size] });
export const { Given } = root;
Given("a {size} coffee", () => undefined);
`,
      "groups/shop/node.ts": `import { defineParameterType } from "@autometa/autometa";
import { root } from "../../steps/root.steps";

const girth = defineParameterType({
  name: "girth",
  regexp: /large|huge/,
  transformer: (text) => {
    if (text === "large") {
      throw new Error("shop rejects large");
    }
    return text;
  },
});
export const shop = root.group("shop", { parameterTypes: [girth] });
shop.Given("a {girth} coffee", () => undefined);
`,
      "features/sizes.feature": `Feature: Sizes

  Scenario Outline: A coffee
    Given a <size> coffee

    Examples:
      | size  |
      | small |
      | large |
      | huge  |
`,
    };
    const dir = join(base, "outline-plan-bound");
    for (const [path, content] of Object.entries(files)) {
      const target = join(dir, ...path.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
    const env = { ...process.env };
    delete env.AUTOMETA_ENVIRONMENT;
    const { report } = await verifyProject({ cwd: dir, env, allStages: true });

    expect(report.diagnostics.filter((entry) => entry.severity === "error" && entry.message.includes("shop rejects large"))).toEqual([]);
    expect(report.diagnostics.filter((entry) => entry.code === "AM2110")).toEqual([]);
  });
});

describe("verify: a parameter type with resolve", () => {
  it("runs its transformer, and leaves the step for the run without calling resolve", async () => {
    const dir = join(base, "resolve");
    const files: Record<string, string> = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["steps/root.steps.ts"] } },
});
`,
      "steps/root.steps.ts": `import { defineParameterType, defineSuite } from "@autometa/autometa";

const order = defineParameterType({
  name: "order",
  regexp: /the \\w+ order/,
  transformer: (nickname) => nickname,
  resolve: () => {
    throw new Error("verify must not call resolve");
  },
});
const table = defineParameterType({
  name: "table",
  regexp: /table \\w+/,
  transformer: async (text) => {
    const number = Number(text.slice(6));
    if (Number.isNaN(number)) {
      throw new Error(\`\${text} has no number\`);
    }
    return number;
  },
  resolve: (number, world) => world.state.tables.get(number),
});

export const root = defineSuite({ parameterTypes: [order, table] });
root.Given("I open {order}", () => undefined);
root.Given("I seat them at {table}", () => undefined);
root.Given("I move {order} to {table}", () => undefined);
`,
      "features/orders.feature": `Feature: Orders

  Scenario: Left for the run
    Given I open the first order
    Given I seat them at table 4

  Scenario: Fails in a transformer
    Given I seat them at table nine

  Scenario: Fails in the second transformer
    Given I move the first order to table ten
`,
    };
    for (const [path, content] of Object.entries(files)) {
      const target = join(dir, ...path.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
    const env = { ...process.env };
    delete env.AUTOMETA_ENVIRONMENT;
    const { report } = await verifyProject({ cwd: dir, env, allStages: true });

    expect(report.diagnostics.filter((entry) => entry.severity === "error").map((entry) => [entry.code, entry.location?.line])).toEqual([
      ["AM2110", 8],
      ["AM2110", 11],
    ]);
    expect(report.diagnostics[0]?.message).toContain("table nine has no number");
    expect(JSON.stringify(report)).toContain("2 steps convert arguments with the scenario's world; they are checked when the scenario runs.");
    expect(JSON.stringify(report)).not.toContain("verify must not call resolve");
  });
});

describe("verify: a module discovered from a folder with no node file", () => {
  it("checks its steps with its group's parameter types, and says nothing of the missing node", async () => {
    const dir = join(base, "implicit-module");
    const files: Record<string, string> = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["groups"], steps: ["suite.ts", "groups/**/*.ts"] },
    modules: { discover: "groups", stepScoping: "scoped" },
  },
});
`,
      "suite.ts": `import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
`,
      "groups/shop/node.ts": `import { defineParameterType } from "@autometa/autometa";
import { root } from "../../suite";

const size = defineParameterType({
  name: "size",
  regexp: /[a-z]+/,
  transformer: (text) => {
    if (text === "huge") {
      throw new Error("no huge size");
    }
    return text;
  },
});
export const shop = root.group("shop", { parameterTypes: [size] });
`,
      "groups/shop/till/till.steps.ts": `import { shop } from "../node";

shop.Given("a {size} coffee", () => undefined);
`,
      "groups/shop/till/till.feature": `Feature: Till

  Scenario: Converts
    Given a small coffee

  Scenario: Does not
    Given a huge coffee
`,
    };
    for (const [path, content] of Object.entries(files)) {
      const target = join(dir, ...path.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
    const env = { ...process.env };
    delete env.AUTOMETA_ENVIRONMENT;
    const { report } = await verifyProject({ cwd: dir, env, allStages: true });

    expect(report.diagnostics.map((entry) => [entry.code, entry.location?.line])).toEqual([["AM2110", 7]]);
  });
});

describe("verify: a parameter type with resolve on a module discovered from a folder with no node file", () => {
  it("runs the transformer of the type the module inherits, and leaves the step for the run", async () => {
    const dir = join(base, "implicit-module-resolve");
    const files: Record<string, string> = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["groups"], steps: ["suite.ts", "groups/**/*.ts"] },
    modules: { discover: "groups", stepScoping: "scoped" },
  },
});
`,
      "suite.ts": `import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
`,
      "groups/shop/node.ts": `import { defineParameterType } from "@autometa/autometa";
import { root } from "../../suite";

const order = defineParameterType({
  name: "order",
  regexp: /the \\w+ order/,
  transformer: (text) => {
    if (text === "the lost order") {
      throw new Error("no lost order");
    }
    return text;
  },
  resolve: () => {
    throw new Error("verify must not call resolve");
  },
});
export const shop = root.group("shop", { parameterTypes: [order] });
`,
      "groups/shop/till/till.steps.ts": `import { shop } from "../node";

shop.Given("I open {order}", () => undefined);
`,
      "groups/shop/till/till.feature": `Feature: Till

  Scenario: Left for the run
    Given I open the first order

  Scenario: Does not convert
    Given I open the lost order
`,
    };
    for (const [path, content] of Object.entries(files)) {
      const target = join(dir, ...path.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
    const env = { ...process.env };
    delete env.AUTOMETA_ENVIRONMENT;
    const { report } = await verifyProject({ cwd: dir, env, allStages: true });

    expect(report.diagnostics.map((entry) => [entry.code, entry.location?.line])).toEqual([["AM2110", 7]]);
    expect(report.diagnostics[0]?.message).toContain("no lost order");
    expect(JSON.stringify(report)).toContain("1 step converts arguments with the scenario's world; it is checked when the scenario runs.");
    expect(JSON.stringify(report)).not.toContain("verify must not call resolve");
  });
});

describe("verify: a parameter type whose regexp has the u flag", () => {
  it("matches and binds accented text, as the run does", async () => {
    const dir = join(base, "unicode");
    const files: Record<string, string> = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["steps/root.steps.ts"] } },
});
`,
      "steps/root.steps.ts": `import { defineParameterType, defineSuite } from "@autometa/autometa";

const city = defineParameterType({ name: "city", regexp: /\\p{Lu}[\\p{L} ]*/u, transformer: (text) => text });
export const root = defineSuite({ parameterTypes: [city] });
root.Given("I visit {city}", () => undefined);
`,
      "features/city.feature": `Feature: Cities

  Scenario: Accented names
    Given I visit São Paulo
    Given I visit Zürich
`,
    };
    for (const [path, content] of Object.entries(files)) {
      const target = join(dir, ...path.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
    const env = { ...process.env };
    delete env.AUTOMETA_ENVIRONMENT;
    const { report } = await verifyProject({ cwd: dir, env, allStages: true });

    expect(report.diagnostics).toEqual([]);
    expect(report.exitCode).toBe(0);
  });
});
