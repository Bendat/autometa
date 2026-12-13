import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { loadProject, resolveLoadedProject } from "../load";
import { planProject } from "../pure";
import { resetTreeRegistry } from "../tree";

import { linkWorkspacePackages } from "./workspace-links";

/**
 * The plan's table and doc-string checks on a suite-tree project (D-100 1.1): a bound step is checked against the options of
 * the definition it binds to, and the finding has the code the step's start gives (AM2301, AM2302, AM2309) at the feature line.
 */
const scratch = resolve(__dirname, "..", "..", ".conformance");
let base: string;

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  linkWorkspacePackages(scratch, ["suite-tree"]);
  base = mkdtempSync(join(scratch, "tree-step-data-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

afterEach(() => {
  resetTreeRegistry();
});

let counter = 0;
const project = (files: Readonly<Record<string, string>>): string => {
  counter += 1;
  const dir = join(base, `project-${counter}`);
  for (const [path, content] of Object.entries(files)) {
    const target = join(dir, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
  return dir;
};

const configOf = (scoping: "scoped" | "global" = "scoped"): string => `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features", "groups"], steps: ["suite.ts", "groups/**/*.ts"] },
    modules: {
      stepScoping: "${scoping}",
      groups: { shop: { root: "groups/shop", modules: ["cart"] }, kitchen: { root: "groups/kitchen", modules: [] } },
    },
  },
});
`;

const SUITE = `import { defineSuite } from "@autometa/suite-tree";

export const root = defineSuite({});
export const { Given, When, Then, tableOf, docStringOf } = root;
`;

const plan = async (dir: string) => {
  const loaded = await loadProject({ cwd: dir, env: { ...process.env, AUTOMETA_ENVIRONMENT: undefined }, definitions: true });
  return planProject(resolveLoadedProject(loaded), { live: loaded.live });
};

const found = (diagnostics: readonly { code: string; uri?: string | undefined; line?: number | undefined; severity: string }[]) =>
  diagnostics.map((entry) => [entry.code, entry.uri?.replace(/\\/g, "/"), entry.line, entry.severity]);

describe("the plan's checks of a step's table and doc string", () => {
  it("gives AM2302 for a table the feature gives a step that declares none, at the feature line, naming the definition", async () => {
    const dir = project({
      "autometa.config.ts": configOf(),
      "suite.ts": `${SUITE}
Given("I place these orders", () => {});
`,
      "features/orders.feature": `Feature: Orders
  Scenario: Place
    Given I place these orders
      | drink | size |
      | Latte | L    |
`,
    });

    const result = await plan(dir);

    expect(found(result.diagnostics)).toEqual([["AM2302", "features/orders.feature", 3, "error"]]);
    const [finding] = result.diagnostics;
    expect(finding?.message).toContain("has a table in the feature, but its definition declares none");
    expect(finding?.message).toContain("features/orders.feature:3");
    expect(finding?.message).toContain("suite.ts:");
    expect(finding?.step).toBe("Given I place these orders");
    expect(finding?.node).toBe("root");
  });

  it("gives AM2309 for a doc string the step does not declare", async () => {
    const dir = project({
      "autometa.config.ts": configOf(),
      "suite.ts": `${SUITE}
When("I send a note", () => {});
`,
      "features/notes.feature": `Feature: Notes
  Scenario: Send
    When I send a note
      """
      hello
      """
`,
    });

    const result = await plan(dir);

    expect(found(result.diagnostics)).toEqual([["AM2309", "features/notes.feature", 3, "error"]]);
    expect(result.diagnostics[0]?.message).toContain("has a doc string in the feature, but its definition declares none");
  });

  it("gives AM2301 and AM2309 for a declared table or doc string the feature does not give", async () => {
    const dir = project({
      "autometa.config.ts": configOf(),
      "suite.ts": `${SUITE}
Given("I place these orders", { table: tableOf() }, () => {});
When("I send a note", { docString: docStringOf() }, () => {});
`,
      "features/missing.feature": `Feature: Missing
  Scenario: Neither
    Given I place these orders
    When I send a note
`,
    });

    const result = await plan(dir);

    expect(found(result.diagnostics)).toEqual([
      ["AM2301", "features/missing.feature", 3, "error"],
      ["AM2309", "features/missing.feature", 4, "error"],
    ]);
    expect(result.diagnostics[0]?.message).toContain("The step declares a table, but this step has none");
    expect(result.diagnostics[1]?.message).toContain("The step declares a doc string, but this step has none");
  });

  it("gives nothing for an optional declaration with none, for a declaration the feature meets, or for a step with neither", async () => {
    const dir = project({
      "autometa.config.ts": configOf(),
      "suite.ts": `${SUITE}
Given("I place these orders", { table: tableOf().optional() }, () => {});
When("I send a note", { docString: docStringOf().optional() }, () => {});
Then("I get {int} orders", { table: tableOf() }, () => {});
Given("the shop is open", () => {});
`,
      "features/fine.feature": `Feature: Fine
  Scenario: Optional absent
    Given I place these orders
    When I send a note
    Given the shop is open
  Scenario: Given
    Given I place these orders
      | drink |
      | Latte |
    When I send a note
      """
      hi
      """
    Then I get 2 orders
      | drink |
      | Latte |
`,
    });

    const result = await plan(dir);

    expect(result.diagnostics.filter((entry) => entry.severity === "error")).toEqual([]);
  });

  it("checks a step against the definition it binds to, not the nearest one on the feature's chain", async () => {
    const dir = project({
      "autometa.config.ts": configOf("global"),
      "suite.ts": `${SUITE}
Given("the shop is open", () => {});
`,
      "groups/kitchen/node.ts": `import { root } from "../../suite";

export const kitchen = root.group("kitchen", {});
kitchen.Given("a ticket with these items", { table: kitchen.tableOf() }, () => {});
`,
      "groups/shop/node.ts": `import { root } from "../../suite";

export const shop = root.group("shop", {});
export const cart = shop.module("cart", {});
`,
      "groups/shop/cart/basket.feature": `Feature: Basket
  Scenario: A ticket from the kitchen
    Given a ticket with these items
      | item |
      | tea  |
  Scenario: Missing for the same step
    Given a ticket with these items
`,
    });

    const result = await plan(dir);

    expect(found(result.diagnostics.filter((entry) => entry.severity === "error"))).toEqual([["AM2301", "groups/shop/cart/basket.feature", 7, "error"]]);
  });

  it("reports a Background step once however many scenarios run it, and each feature line on its own", async () => {
    const dir = project({
      "autometa.config.ts": configOf(),
      "suite.ts": `${SUITE}
Given("I place these orders", () => {});
Given("I place the {word} orders", { table: tableOf() }, () => {});
`,
      "features/bg.feature": `Feature: Background
  Background:
    Given I place these orders
      | drink |
      | Latte |
  Scenario: One
    Given I place the big orders
  Scenario: Two
    Given I place the big orders
`,
    });

    const result = await plan(dir);

    expect(found(result.diagnostics)).toEqual([
      ["AM2302", "features/bg.feature", 3, "error"],
      ["AM2301", "features/bg.feature", 7, "error"],
      ["AM2301", "features/bg.feature", 9, "error"],
    ]);
  });
  it("leaves a scenario with no steps of its own without the Background's steps, so an undefined Background step is not reported for it", async () => {
    const dir = project({
      "autometa.config.ts": configOf(),
      "suite.ts": `${SUITE}
Given("a step that exists", () => {});
`,
      "features/drafts.feature": `Feature: Drafts
  Background:
    Given a step nobody wrote

  Scenario: not written yet

  Scenario Outline: rows not written yet
    Examples:
      | row |
      | one |
`,
      "features/written.feature": `Feature: Written
  Background:
    Given a step nobody wrote

  Scenario: written
    Given a step that exists
`,
    });

    const result = await plan(dir);

    // The empty scenarios never run the Background (D-117), so only the feature that has a scenario with steps reports it.
    expect(found(result.diagnostics.filter((entry) => entry.severity === "error"))).toEqual([
      ["AM2101", "features/written.feature", 3, "error"],
    ]);
  });
});
