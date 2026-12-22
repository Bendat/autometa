import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { loadProject, resolveLoadedProject } from "../load";
import { planProject } from "../pure";
import { resetTreeRegistry } from "../tree";

import { linkWorkspacePackages } from "./workspace-links";

/**
 * The plan's check of a feature table's header against the columns a step declares (AM2303, AM2304, AM2312), wherever the
 * step is defined: on the root node, or on a group's module node; with scoped or global step visibility; with groups
 * written in the config or discovered from folders. The check reads the header only, so no cell is converted.
 */
const scratch = resolve(__dirname, "..", "..", ".conformance");
let base: string;

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  linkWorkspacePackages(scratch, ["suite-tree"]);
  base = mkdtempSync(join(scratch, "tree-step-columns-"));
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

type Scoping = "scoped" | "global";
type Groups = "discovered" | "declared";

const configOf = (scoping: Scoping, groups: Groups): string => `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features", "groups"], steps: ["suite.ts", "groups/**/node.ts", "groups/**/*.steps.ts"] },
    modules: {
      stepScoping: "${scoping}",
${groups === "discovered" ? '      discover: "groups",' : '      groups: { shop: { root: "groups/shop", modules: ["cart"] } },'}
    },
  },
});
`;

const SUITE = `import { defineSuite } from "@autometa/suite-tree";

export const root = defineSuite({});
export const { Given, When, Then, tableOf, docStringOf } = root;
`;

const NODE = `import { root } from "../../suite";

export const shop = root.group("shop", {});
export const cart = shop.module("cart", {});
`;

const found = (diagnostics: readonly { code: string; uri?: string | undefined; line?: number | undefined; severity: string }[]) =>
  diagnostics.filter((entry) => entry.severity === "error").map((entry) => [entry.code, entry.uri?.replace(/\\/g, "/"), entry.line]);

const plan = async (dir: string) => {
  const loaded = await loadProject({ cwd: dir, env: { ...process.env, AUTOMETA_ENVIRONMENT: undefined }, definitions: true });
  return planProject(resolveLoadedProject(loaded), { live: loaded.live });
};

/** A project whose step is defined on `where` and whose one feature sits under the cart module (or at the root). */
const build = (where: "root" | "module", scoping: Scoping, groups: Groups, stepDefinition: (target: string) => string, feature: string): string => {
  const target = where === "root" ? "root" : "cart";
  const featurePath = where === "root" ? "features/orders.feature" : "groups/shop/cart/orders.feature";
  return project({
    "autometa.config.ts": configOf(scoping, groups),
    "suite.ts": where === "root" ? `${SUITE}\n${stepDefinition("root")}\n` : SUITE,
    ...(where === "module"
      ? { "groups/shop/node.ts": NODE, "groups/shop/cart/cart.steps.ts": `import { cart } from "../node";\n\n${stepDefinition(target)}\n` }
      : {}),
    [featurePath]: feature,
  });
};

const DECLARES_FROM = (target: string): string => `${target}.Given("I fly from the field", { table: ${target}.tableOf({ from: "string" }) }, () => {});`;

const TWO_TABLES = `Feature: Orders
  Scenario: Two headers
    Given I fly from the field
      | name | from |
      | Ada  | Lyon |
  Scenario: One header
    Given I fly from the field
      | from |
      | Lyon |
`;

describe("the plan's check of a table's header against the declared columns", () => {
  const combinations: [where: "root" | "module", scoping: Scoping, groups: Groups][] = [
    ["module", "scoped", "discovered"],
    ["module", "scoped", "declared"],
    ["module", "global", "discovered"],
    ["module", "global", "declared"],
    ["root", "scoped", "declared"],
    ["root", "global", "declared"],
  ];

  it.each(combinations)("reports AM2304 for the undeclared column of a step on the %s node (%s steps, %s groups)", async (where, scoping, groups) => {
    const dir = build(where, scoping, groups, DECLARES_FROM, TWO_TABLES);

    const result = await plan(dir);

    const path = where === "root" ? "features/orders.feature" : "groups/shop/cart/orders.feature";
    expect(found(result.diagnostics)).toEqual([["AM2304", path, 3]]);
    expect(result.diagnostics[0]?.message).toContain("Column 'name' is not one of the columns the step declares ('from')");
    expect(result.diagnostics[0]?.step).toBe("Given I fly from the field");
  });

  const onModule = (definition: string, feature: string): string =>
    build("module", "scoped", "discovered", (target) => definition.split("$").join(target), feature);

  const FEATURE = (step: string, rows: string): string => `Feature: Orders
  Scenario: One
    Given ${step}
${rows
  .split("\n")
  .map((row) => `      ${row}`)
  .join("\n")}
`;

  it("reports a declared column the table has no header for (AM2303), and an undeclared one (AM2304), one finding each", async () => {
    const dir = onModule(
      `$.Given("I fly from the field", { table: $.tableOf({ from: "string", to: "string" }) }, () => {});`,
      FEATURE("I fly from the field", "| name | from |\n| Ada  | Lyon |")
    );

    const result = await plan(dir);

    expect(found(result.diagnostics)).toEqual([
      ["AM2303", "groups/shop/cart/orders.feature", 3],
      ["AM2304", "groups/shop/cart/orders.feature", 3],
    ]);
    expect(result.diagnostics[0]?.message).toContain("Column 'to' is missing");
  });

  it("reports an extra column of a custom column type (a tableOf of latitude and longitude)", async () => {
    const dir = onModule(
      `$.Given("a stop at these points", { table: $.tableOf({ latitude: "string", longitude: "string" }) }, () => {});`,
      FEATURE("a stop at these points", "| latitude | longitude | altitude |\n| 1.5 | 2.5 | 100 |")
    );

    const result = await plan(dir);

    expect(found(result.diagnostics)).toEqual([["AM2304", "groups/shop/cart/orders.feature", 3]]);
    expect(result.diagnostics[0]?.message).toContain("Column 'altitude' is not one of the columns the step declares");
  });

  it("gives no AM2304 for an unnamed column when the step's extraColumns is a cell type; the rest is still reported", async () => {
    const dir = onModule(
      [
        `$.Given("I read this order", { table: $.tableOf({ status: "string" }, { extraColumns: "json" }) }, () => {});`,
        `$.Given("I read this open order", { table: $.tableOf({}, { extraColumns: "json" }), transpose: true }, () => {});`,
        `$.Given("I read this paid order", { table: $.tableOf({ status: "string", total: "string" }, { extraColumns: "json" }) }, () => {});`,
      ].join("\n"),
      `Feature: Orders
  Scenario: Open columns
    Given I read this order
      | status | coupon | gift |
      | paid   | #null  | true |
    Given I read this open order
      | total | 12.5  |
      | note  | hello |
  Scenario: Still checked
    Given I read this paid order
      | status | coupon | coupon |
      | paid   | #null  | #null  |
`
    );

    const result = await plan(dir);

    expect(found(result.diagnostics).map(([code, , line]) => [code, line])).toEqual([
      ["AM2303", 10],
      ["AM2312", 10],
    ]);
  });

  it("reports two headers that read as one column (AM2312)", async () => {
    const dir = onModule(
      `$.Given("I fly from the field", { table: $.tableOf({ from: "string" }) }, () => {});`,
      FEATURE("I fly from the field", "| from | From |\n| Lyon | Lyon |")
    );

    const result = await plan(dir);

    // As the step's start reports it: neither header is claimed by the column, so each is also one no column reads.
    expect(found(result.diagnostics).map(([code]) => code)).toEqual(["AM2312", "AM2304", "AM2304"]);
  });

  it("gives nothing for a table that fits, an optional column left out, an extra column the step allows, or an untyped table", async () => {
    const dir = onModule(
      [
        `$.Given("I fly from the field", { table: $.tableOf({ from: "string", to: { type: "string", optional: true } }) }, () => {});`,
        `$.Given("I fly with extras", { table: $.tableOf({ from: "string" }, { extraColumns: "ignore" }) }, () => {});`,
        `$.Given("I fly anywhere", { table: $.tableOf() }, () => {});`,
      ].join("\n"),
      `Feature: Orders
  Scenario: Fits
    Given I fly from the field
      | From | to   |
      | Lyon | Nice |
    Given I fly from the field
      | from |
      | Lyon |
    Given I fly with extras
      | from | note |
      | Lyon | x    |
    Given I fly anywhere
      | anything | at all |
      | 1        | 2      |
`
    );

    const result = await plan(dir);

    expect(found(result.diagnostics)).toEqual([]);
  });

  it("reads the first column of a table the step transposes", async () => {
    const dir = onModule(
      `$.Given("I fly from the field", { table: $.tableOf({ from: "string" }), transpose: true }, () => {});`,
      FEATURE("I fly from the field", "| from | Lyon |\n| name | Ada  |")
    );

    const result = await plan(dir);

    expect(found(result.diagnostics)).toEqual([["AM2304", "groups/shop/cart/orders.feature", 3]]);
    expect(result.diagnostics[0]?.message).toContain("Column 'name' is not one of the columns the step declares");
  });

  it("leaves a table whose header is an outline's placeholder to the run, and checks one whose header is written", async () => {
    const dir = onModule(
      `$.Given("I fly from the field", { table: $.tableOf({ from: "string" }) }, () => {});`,
      `Feature: Orders
  Scenario Outline: Placeholder header
    Given I fly from the field
      | <column> |
      | Lyon     |
    Examples:
      | column |
      | from   |
  Scenario Outline: Written header
    Given I fly from the field
      | from | name   |
      | Lyon | <name> |
    Examples:
      | name |
      | Ada  |
`
    );

    const result = await plan(dir);

    expect(found(result.diagnostics)).toEqual([["AM2304", "groups/shop/cart/orders.feature", 10]]);
  });

  it("checks a written header row when only the first column holds a placeholder, and the reverse for a transposed step", async () => {
    const dir = onModule(
      `$.Given("I fly from the field", { table: $.tableOf({ from: "string" }) }, () => {});
$.Given("I fly across the field", { table: $.tableOf({ from: "string" }), transpose: true }, () => {});`,
      `Feature: Orders
  Scenario Outline: Placeholder in the first column of the body
    Given I fly from the field
      | from   | name |
      | <from> | Ada  |
    Examples:
      | from |
      | Lyon |
  Scenario Outline: Placeholder in the first row of a transposed table
    Given I fly across the field
      | from | <from> |
      | name | Ada    |
    Examples:
      | from |
      | Lyon |
`
    );

    const result = await plan(dir);

    expect(found(result.diagnostics)).toEqual([
      ["AM2304", "groups/shop/cart/orders.feature", 3],
      ["AM2304", "groups/shop/cart/orders.feature", 10],
    ]);
  });

  it("reports a Background step once however many scenarios run it, and each undeclared column on its own", async () => {
    const dir = onModule(
      `$.Given("I fly from the field", { table: $.tableOf({ from: "string" }) }, () => {});`,
      `Feature: Orders
  Background:
    Given I fly from the field
      | from | name | note |
      | Lyon | Ada  | x    |
  Scenario: One
    Given I fly from the field
      | from |
      | Lyon |
  Scenario: Two
    Given I fly from the field
      | from |
      | Lyon |
`
    );

    const result = await plan(dir);

    expect(found(result.diagnostics)).toEqual([
      ["AM2304", "groups/shop/cart/orders.feature", 3],
      ["AM2304", "groups/shop/cart/orders.feature", 3],
    ]);
  });

  describe("the other table and doc-string checks, for a step on a scoped module node", () => {
    it("gives AM2301, AM2302 and AM2309 at the feature line", async () => {
      const dir = onModule(
        [
          `$.Given("I fly from the field", { table: $.tableOf({ from: "string" }) }, () => {});`,
          `$.Given("I fly with no table", () => {});`,
          `$.When("I send a note", { docString: $.docStringOf() }, () => {});`,
        ].join("\n"),
        `Feature: Orders
  Scenario: Wrong data
    Given I fly from the field
    Given I fly with no table
      | from |
      | Lyon |
    When I send a note
`
      );

      const result = await plan(dir);

      expect(found(result.diagnostics)).toEqual([
        ["AM2301", "groups/shop/cart/orders.feature", 3],
        ["AM2302", "groups/shop/cart/orders.feature", 4],
        ["AM2309", "groups/shop/cart/orders.feature", 7],
      ]);
    });
  });
});
