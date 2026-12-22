import { StepDataError, defineDocStringType, defineTableType, docStringOf, tableOf, type StandardSchemaV1 } from "@autometa/gherkin";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SuiteTreeError, defineParameterType, defineStepPack, defineSuite, getRegistry, resetRegistry } from "../index";
import { endEpoch, epochOf } from "../fixture-runtime";
import { stepDataProblems, undeclaredStepData, undeclaredStepDataError } from "../step-data";
import { runFeature } from "./feature-harness";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * A step that declares a table or a doc string reads it typed from the world (data-tables DT4, DT6, DT8, DT12, DT13), and a
 * step that declares none has none: a feature that gives it one fails when the step starts (AM2302, AM2309). Each case runs
 * a whole feature the way a host does, so the conversion is the executor's, with the cell types of the feature's own nodes.
 */

beforeEach(() => resetRegistry());
afterEach(async () => {
  await endEpoch(epochOf()).catch(() => undefined);
});

const feature = (steps: string): string => `Feature: Cafe\n  Scenario: order\n${steps}`;

const TABLE = `    Given I place these orders
      | drink      | size | shots |
      | Flat White | M    | 2     |
      | Latte      | L    | 1     |
`;

const size = defineParameterType({ name: "drinkSize", regexp: /S|M|L/, transformer: (text) => text.toLowerCase() });

/** A Standard Schema that checks a JSON order and gives it back, the shape a schema library would. */
const orderSchema: StandardSchemaV1<unknown, { drink: string; shots: number }> = {
  "~standard": {
    version: 1,
    vendor: "test",
    validate: (value) => {
      const order = value as { drink?: unknown; shots?: unknown };
      return typeof order.drink === "string" && typeof order.shots === "number"
        ? { value: { drink: order.drink, shots: order.shots } }
        : { issues: [{ message: "an order has a drink and a number of shots" }] };
    },
  },
};

describe("a declared table", () => {
  it("is on the world typed, with the cell types of the node: a built-in, and the node's own by name", async () => {
    const seen: unknown[] = [];
    const root = defineSuite({ parameterTypes: [size] });
    root.Given("I place these orders", { table: root.tableOf({ drink: "string", size: "drinkSize", shots: "int" }) }, ({ table }: any) => {
      seen.push(table.hashes(), table.column("shots"), table.cell(1, 1), table.raw()[0]);
    });
    expect(await runFeature(root, feature(TABLE))).toEqual([]);
    expect(seen).toEqual([
      [{ drink: "Flat White", size: "m", shots: 2 }, { drink: "Latte", size: "l", shots: 1 }],
      [2, 1],
      "M",
      ["drink", "size", "shots"],
    ]);
  });

  it("is read in a function handler as `this.table` and in a step of a group, with the group's inherited types", async () => {
    const seen: unknown[] = [];
    const root = defineSuite({ parameterTypes: [size] });
    const cafe = root.group("cafe", {});
    cafe.Given("I place these orders", { table: cafe.tableOf({ size: "drinkSize", drink: "string", shots: "int" }) }, function (this: any) {
      seen.push(this.table.hashes().map((row: any) => row.size));
    });
    expect(await runFeature(root, feature(TABLE), cafe)).toEqual([]);
    expect(seen).toEqual([["m", "l"]]);
  });

  it("is an untyped table of strings with `tableOf()`", async () => {
    const seen: unknown[] = [];
    const root = defineSuite({});
    root.Given("I place these orders", { table: tableOf() }, ({ table }: any) => {
      seen.push(table.hashes());
    });
    expect(await runFeature(root, feature(TABLE))).toEqual([]);
    expect(seen).toEqual([[{ drink: "Flat White", size: "M", shots: "2" }, { drink: "Latte", size: "L", shots: "1" }]]);
  });

  it("is read through `transpose: true` when the feature writes it vertically, by the same declaration", async () => {
    const seen: unknown[] = [];
    const root = defineSuite({});
    const OrderOptions = tableOf({ size: "word", shots: "int" });
    root.Given("I place an order", { table: OrderOptions, transpose: true }, ({ table }: any) => {
      seen.push(table.hashes(), table.raw());
    });
    root.Given("I place a horizontal order", { table: OrderOptions }, ({ table }: any) => {
      seen.push(table.hashes());
    });
    const vertical = "    Given I place an order\n      | size  | M |\n      | shots | 2 |\n";
    const horizontal = "    Given I place a horizontal order\n      | size | shots |\n      | M    | 2     |\n";
    expect(await runFeature(root, feature(vertical + horizontal))).toEqual([]);
    expect(seen).toEqual([[{ size: "M", shots: 2 }], [["size", "shots"], ["M", "2"]], [{ size: "M", shots: 2 }]]);
  });

  it("is converted by a registered table type, whose `value` the handler gets, in a group below the node that registered it", async () => {
    const seen: unknown[] = [];
    const orderLines = defineTableType({
      name: "orderLines",
      columns: { drink: "string", size: "string", shots: "int" },
      entry: (row) => `${row.shots}x ${row.drink}`,
    });
    const root = defineSuite({ tableTypes: [orderLines] });
    const cafe = root.group("cafe", {});
    cafe.Given("I place these orders", { table: orderLines }, ({ table }: any) => {
      seen.push(table.value, table.hashes()[0]);
    });
    expect(await runFeature(root, feature(TABLE), cafe)).toEqual([]);
    expect(seen).toEqual([["2x Flat White", "1x Latte"], { drink: "Flat White", size: "M", shots: 2 }]);
  });

  it("fails with the converter's own error, naming the row, when a registered type's converter throws (AM3302)", async () => {
    const strict = defineTableType({
      name: "strict",
      columns: { drink: "string" },
      entry: (row) => {
        throw new Error(`no ${row.drink} today`);
      },
    });
    const root = defineSuite({ tableTypes: [strict] });
    root.Given("I place these orders", { table: strict }, () => undefined);
    const failures = await runFeature(root, feature("    Given I place these orders\n      | drink |\n      | Mocha |\n"));
    expect(failures[0]).toContain("AM3302");
    expect(failures[0]).toContain("no Mocha today");
  });

  it("is not on the world once the step ends: the next step, which declares none, has none", async () => {
    const seen: unknown[] = [];
    const root = defineSuite({});
    root.Given("I place these orders", { table: tableOf() }, ({ table }: any) => {
      seen.push(table.height);
    });
    root.Given("nothing is declared", function (this: any) {
      seen.push(this.table, this.docString);
    });
    expect(await runFeature(root, feature(`${TABLE}    And nothing is declared\n`))).toEqual([]);
    expect(seen).toEqual([3, undefined, undefined]);
  });

  it("fails with AM2301 when the step declares a table and the feature gives none, and the handler does not run", async () => {
    let ran = false;
    const root = defineSuite({});
    root.Given("I place these orders", { table: tableOf({ drink: "string" }) }, () => {
      ran = true;
    });
    const failures = await runFeature(root, feature("    Given I place these orders\n"));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("AM2301");
    expect(failures[0]).toContain("make it optional");
    expect(ran).toBe(false);
  });

  it("passes with `.optional()` and no table: the table is undefined", async () => {
    const seen: unknown[] = [];
    const root = defineSuite({});
    root.Given("I place these orders", { table: tableOf({ drink: "string" }).optional() }, ({ table }: any) => {
      seen.push(table === undefined ? "none" : table.hashes());
    });
    expect(await runFeature(root, feature("    Given I place these orders\n    And I place these orders\n      | drink |\n      | Latte |\n"))).toEqual([]);
    expect(seen).toEqual(["none", [{ drink: "Latte" }]]);
  });

  it("fails with the cell's own error when a cell does not match its column type (AM2305)", async () => {
    const root = defineSuite({ parameterTypes: [size] });
    root.Given("I place these orders", { table: root.tableOf({ size: "drinkSize" }) }, () => undefined);
    const failures = await runFeature(root, feature("    Given I place these orders\n      | size |\n      | XL   |\n"));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("AM2305");
  });
});

describe("a step that declares no table", () => {
  it("fails with AM2302 when the feature gives it one, before the handler runs", async () => {
    let ran = false;
    const root = defineSuite({});
    root.Given("I place these orders", () => {
      ran = true;
    });
    const failures = await runFeature(root, feature(TABLE));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("AM2302");
    expect(failures[0]).toContain('Given("I place these orders") has a table in the feature, but its definition declares none');
    expect(failures[0]).toContain("{ table: tableOf() }");
    expect(ran).toBe(false);
  });

  it("fails the same way when it declares a doc string only: the table is refused first, before the missing doc string is", async () => {
    const root = defineSuite({});
    root.Given("I place these orders", { docString: docStringOf() }, () => undefined);
    const failures = await runFeature(root, feature(TABLE));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("AM2302");
    expect(failures[0]).not.toContain("AM2309");
  });

  it("fails the same way in a step of a pack", async () => {
    const pack = defineStepPack("orders", {}, ({ Given }) => {
      Given("I place these orders", () => undefined);
    });
    const root = defineSuite({ use: [pack] });
    const failures = await runFeature(root, feature(TABLE));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("AM2302");
  });

  it("runs as ever when the feature gives it nothing", async () => {
    const seen: unknown[] = [];
    const root = defineSuite({});
    root.Given("I place these orders", function (this: any) {
      seen.push(this.table, this.docString);
    });
    expect(await runFeature(root, feature("    Given I place these orders\n"))).toEqual([]);
    expect(seen).toEqual([undefined, undefined]);
  });
});

describe("a declared doc string", () => {
  const NOTE = '    Given I read this note\n      """json\n      { "drink": "Latte", "shots": 1 }\n      """\n';

  it("has its content and its content type, from the fence", async () => {
    const seen: unknown[] = [];
    const root = defineSuite({});
    root.Given("I read this note", { docString: docStringOf() }, ({ docString }: any) => {
      seen.push(docString.content, docString.contentType, "value" in docString);
    });
    root.Given("I read this plain note", { docString: docStringOf() }, ({ docString }: any) => {
      seen.push(docString.content, docString.contentType);
    });
    const plain = '    Given I read this plain note\n      """\n      two oat milks\n      """\n';
    expect(await runFeature(root, feature(NOTE + plain))).toEqual([]);
    expect(seen).toEqual(['{ "drink": "Latte", "shots": 1 }', "json", false, "two oat milks", undefined]);
  });

  it("has a `value` parsed and checked by `docStringOf.json(Schema)`", async () => {
    const seen: unknown[] = [];
    const root = defineSuite({});
    root.Given("I read this note", { docString: root.docStringOf.json(orderSchema) }, ({ docString }: any) => {
      seen.push(docString.value, docString.contentType);
    });
    expect(await runFeature(root, feature(NOTE))).toEqual([]);
    expect(seen).toEqual([{ drink: "Latte", shots: 1 }, "json"]);
  });

  it("fails with AM2311 when the json fails its schema, and AM2310 for another content type", async () => {
    const root = defineSuite({});
    root.Given("I read this note", { docString: docStringOf.json(orderSchema) }, () => undefined);
    const wrongShape = '    Given I read this note\n      """json\n      { "drink": 3 }\n      """\n';
    const failures = await runFeature(root, feature(wrongShape));
    expect(failures[0]).toContain("AM2311");
    resetRegistry();
    const xml = defineSuite({});
    xml.Given("I read this note", { docString: docStringOf.json() }, () => undefined);
    const wrongType = '    Given I read this note\n      """xml\n      <a/>\n      """\n';
    expect((await runFeature(xml, feature(wrongType)))[0]).toContain("AM2310");
  });

  it("is converted by a registered doc-string type", async () => {
    const seen: unknown[] = [];
    const receipt = defineDocStringType({ name: "receipt", transformer: (content) => content.split("\n").length });
    const root = defineSuite({ docStringTypes: [receipt] });
    root.Given("I read this note", { docString: receipt }, ({ docString }: any) => {
      seen.push(docString.value, docString.content);
    });
    expect(await runFeature(root, feature('    Given I read this note\n      """\n      one\n      two\n      """\n'))).toEqual([]);
    expect(seen).toEqual([2, "one\ntwo"]);
  });

  it("fails with AM2309 when the step declares one and the feature gives none", async () => {
    const root = defineSuite({});
    root.Given("I read this note", { docString: docStringOf() }, () => undefined);
    const failures = await runFeature(root, feature("    Given I read this note\n"));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("AM2309");
  });

  it("passes with `.optional()` and none", async () => {
    const seen: unknown[] = [];
    const root = defineSuite({});
    root.Given("I read this note", { docString: docStringOf().optional() }, ({ docString }: any) => {
      seen.push(docString);
    });
    expect(await runFeature(root, feature("    Given I read this note\n"))).toEqual([]);
    expect(seen).toEqual([undefined]);
  });

  it("fails with AM2309 when the feature gives one to a step that declares none", async () => {
    let ran = false;
    const root = defineSuite({});
    root.Given("I read this note", () => {
      ran = true;
    });
    const failures = await runFeature(root, feature(NOTE));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("AM2309");
    expect(failures[0]).toContain("{ docString: docStringOf() }");
    expect(ran).toBe(false);
  });
});

describe("a table and a doc string on one step", () => {
  const BOTH_TABLE_FIRST = '    Given I place these orders with a note\n      | drink |\n      | Latte |\n      """\n      no sugar\n      """\n';
  const BOTH_DOC_FIRST = '    Given I place these orders with a note\n      """\n      no sugar\n      """\n      | drink |\n      | Latte |\n';

  it.each([["table first", BOTH_TABLE_FIRST], ["doc string first", BOTH_DOC_FIRST]])("arrive on the world, each declared on its own, %s", async (_name, written) => {
    const seen: unknown[] = [];
    const root = defineSuite({});
    root.Given("I place these orders with a note", { table: tableOf({ drink: "string" }), docString: docStringOf() }, ({ table, docString }: any) => {
      seen.push(table.hashes(), docString.content);
    });
    expect(await runFeature(root, feature(written))).toEqual([]);
    expect(seen).toEqual([[{ drink: "Latte" }], "no sugar"]);
  });

  it("are checked one by one: a step that declares only the table fails for the doc string with AM2309", async () => {
    const root = defineSuite({});
    root.Given("I place these orders with a note", { table: tableOf() }, () => undefined);
    const failures = await runFeature(root, feature(BOTH_TABLE_FIRST));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("AM2309");
  });

  it("are both reported when a step declares neither", async () => {
    const root = defineSuite({});
    root.Given("I place these orders with a note", () => undefined);
    const failures = await runFeature(root, feature(BOTH_TABLE_FIRST));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("AM2302");
    expect(failures[0]).toContain("AM2309");
  });
});

describe("a step pack's steps", () => {
  it("take the same options and get the same world", async () => {
    const seen: unknown[] = [];
    const pack = defineStepPack("orders", {}, ({ Given }) => {
      Given("I place these orders", { table: tableOf({ drink: "string", shots: "int" }), docString: docStringOf.json() }, ({ table, docString }: any) => {
        seen.push(table.hashes(), docString.value);
      });
    });
    const root = defineSuite({ use: [pack] });
    // a table with no doc string: the doc string the pack's step declares is missing
    const tableOnly = "    Given I place these orders\n      | drink | shots |\n      | Latte | 1     |\n";
    expect((await runFeature(root, feature(tableOnly)))[0]).toContain("AM2309");
    seen.length = 0;
    const given = '    Given I place these orders\n      | drink | shots |\n      | Latte | 1     |\n      """json\n      [1, 2]\n      """\n';
    expect(await runFeature(root, feature(given))).toEqual([]);
    expect(seen).toEqual([[{ drink: "Latte", shots: 1 }], [1, 2]]);
  });
});

describe("registering a step", () => {
  const failure = (run: () => unknown): Error => {
    try {
      run();
    } catch (error) {
      return error as Error;
    }
    throw new Error("expected a failure");
  };

  it("with a table or doc-string type that no node on its chain registered is refused (D-41 5), naming the type and the slot", () => {
    const stray = defineTableType({ name: "stray", row: (cells) => cells });
    const strayNote = defineDocStringType({ name: "strayNote", transformer: (content) => content });
    const root = defineSuite({});
    const refusedTable = failure(() => root.Given("a table", { table: stray } as never, () => undefined));
    expect(refusedTable).toBeInstanceOf(SuiteTreeError);
    expect(refusedTable.message).toContain("AM2502");
    expect(refusedTable.message).toContain('the table type "stray" is not registered on this node or an ancestor');
    expect(refusedTable.message).toContain("tableTypes: [stray]");
    const refusedNote = failure(() => root.Given("a note", { docString: strayNote.optional() } as never, () => undefined));
    expect(refusedNote.message).toContain('the doc-string type "strayNote" is not registered');
    expect(refusedNote.message).toContain("docStringTypes: [strayNote]");
  });

  it("takes a type its node's ancestors registered, but not one of a node below or beside it", () => {
    const lines = defineTableType({ name: "lines", row: (cells) => cells });
    const root = defineSuite({ tableTypes: [lines] });
    const cafe = root.group("cafe", {});
    expect(() => cafe.Given("a table", { table: lines }, () => undefined)).not.toThrow();
    const bar = root.group("bar", { tableTypes: [defineTableType({ name: "tab", row: (cells) => cells })] });
    const tab = defineTableType({ name: "tab", row: (cells) => cells });
    expect(failure(() => cafe.Given("a tab", { table: tab } as never, () => undefined)).message).toContain('the table type "tab" is not registered');
    expect(() => bar.Given("a tab", { table: tab }, () => undefined)).not.toThrow();
  });

  it("with options that are not declarations is refused", () => {
    const root = defineSuite({});
    expect(failure(() => root.Given("rows", { table: [["a"]] } as never, () => undefined)).message).toContain("table must come from tableOf(...)");
    expect(failure(() => root.Given("text", { docString: "text" } as never, () => undefined)).message).toContain("docString must come from docStringOf(...)");
    expect(failure(() => root.Given("flip", { transpose: true } as never, () => undefined)).message).toContain("transpose reads a table that the step declares");
    expect(failure(() => root.Given("flip", { table: tableOf(), transpose: "yes" } as never, () => undefined)).message).toContain("transpose must be true or false");
  });

  it("carries the declarations on its registration, unchanged", () => {
    const table = tableOf({ a: "int" });
    const docString = docStringOf();
    const root = defineSuite({});
    root.Given("both", { timeout: 1000, table, docString, transpose: true }, () => undefined);
    const options = (getRegistry().registrations[0] as any).options;
    expect(options).toEqual({ timeout: 1000, table, docString, transpose: true });
  });

  it("has the gherkin package's builders on every node, so a step file takes them from its node", () => {
    const root = defineSuite({});
    expect(root.tableOf).toBe(tableOf);
    expect(root.docStringOf).toBe(docStringOf);
    expect(root.group("cafe", {}).tableOf).toBe(tableOf);
  });
});

describe("undeclaredStepData, the check slice 3b runs at plan time", () => {
  const subject = { keyword: "Given", expression: "I place these orders" };

  it("finds nothing where the declarations cover what the feature gives", () => {
    expect(undeclaredStepData(subject, {}, { hasTable: false, hasDocString: false })).toEqual([]);
    expect(undeclaredStepData(subject, { table: tableOf(), docString: docStringOf() }, { hasTable: true, hasDocString: true })).toEqual([]);
    expect(undeclaredStepData(subject, { table: tableOf() }, { hasTable: false, hasDocString: false })).toEqual([]);
  });

  it("names the code, the step and the fix for each argument that is given and not declared", () => {
    const [table, docString, extra] = undeclaredStepData(subject, {}, { hasTable: true, hasDocString: true });
    expect(table).toBeInstanceOf(StepDataError);
    expect(table?.code).toBe("AM2302");
    expect(docString?.code).toBe("AM2309");
    expect(extra).toBeUndefined();
    const together = undeclaredStepDataError([table as StepDataError, docString as StepDataError]);
    expect(together?.message.startsWith("AM2302: ")).toBe(true);
    expect(together?.message).toContain("AM2309");
    expect(undeclaredStepDataError([])).toBeUndefined();
  });
});

describe("stepDataProblems, the plan's check of a bound step", () => {
  const subject = { keyword: "Given", expression: "I place these orders" };
  const none = { hasTable: false, hasDocString: false };

  it("adds a declaration the feature does not meet to what an undeclared one finds", () => {
    expect(stepDataProblems(subject, {}, none)).toEqual([]);
    expect(stepDataProblems(subject, { table: tableOf(), docString: docStringOf() }, none).map((problem) => problem.code)).toEqual(["AM2301", "AM2309"]);
    expect(stepDataProblems(subject, {}, { hasTable: true, hasDocString: true }).map((problem) => problem.code)).toEqual(["AM2302", "AM2309"]);
    expect(stepDataProblems(subject, { table: tableOf().optional(), docString: docStringOf().optional() }, none)).toEqual([]);
    expect(stepDataProblems(subject, { table: tableOf(), docString: docStringOf() }, { hasTable: true, hasDocString: true })).toEqual([]);
  });

  it("says what the step's start says for a missing table and doc string", async () => {
    const root = defineSuite({});
    root.Given("I place these orders", { table: root.tableOf() }, () => undefined);
    root.Given("I send a note", { docString: root.docStringOf() }, () => undefined);
    const [table, docString] = [
      stepDataProblems(subject, { table: tableOf() }, none)[0],
      stepDataProblems({ keyword: "Given", expression: "I send a note" }, { docString: docStringOf() }, none)[0],
    ];
    const tableFailure = await runFeature(root, feature("    Given I place these orders\n"));
    const docStringFailure = await runFeature(root, feature("    Given I send a note\n"));
    expect(tableFailure.map(String).join("\n")).toContain(table?.message ?? "no table message");
    expect(docStringFailure.map(String).join("\n")).toContain(docString?.message ?? "no doc string message");
  });
});

describe("a table that reads its unnamed columns with a cell type", () => {
  it("reads an open key/value table, transposed, with the markers applied", async () => {
    const seen: unknown[] = [];
    const root = defineSuite({});
    root.Given("I read this order", { table: root.tableOf({}, { extraColumns: "json" }), transpose: true }, ({ table }: any) => {
      seen.push(table.hashes());
    });
    const failures = await runFeature(
      root,
      feature(`    Given I read this order
      | total  | 12.5          |
      | coupon | #null         |
      | gift   | #notpresent   |
      | lines  | [{"sku":"a"}] |
`)
    );
    expect(failures).toEqual([]);
    expect(seen).toEqual([[{ total: 12.5, coupon: null, lines: [{ sku: "a" }] }]]);
  });

  it("is not an AM2304 in the plan's header check, in a row header or a transposed first column", () => {
    const subject = { keyword: "Given", expression: "I read this order" };
    const presence = { hasTable: true, hasDocString: false, tableHeader: { row: ["status", "coupon"], column: ["status", "coupon"] } };
    const open = tableOf({ status: "string" }, { extraColumns: "json" });
    const closed = tableOf({ status: "string" });

    expect(stepDataProblems(subject, { table: open }, presence)).toEqual([]);
    expect(stepDataProblems(subject, { table: open, transpose: true }, presence)).toEqual([]);
    expect(stepDataProblems(subject, { table: closed }, presence).map((problem) => problem.code)).toEqual(["AM2304"]);
    expect(stepDataProblems(subject, { table: tableOf({ status: "string", total: "string" }, { extraColumns: "json" }) }, presence).map((problem) => problem.code)).toEqual(["AM2303"]);
  });
});

describe("a step that timed out while its data was being converted", () => {
  const NOTE = '    Given I read this note\n      """\n      Two oat milk, one decaf.\n      """\n';
  const later = (milliseconds: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, milliseconds));

  it("does not run its handler when an asynchronous doc-string transformer settles after the timeout", async () => {
    let ran = false;
    const slowNote = defineDocStringType({
      name: "slowNote",
      transformer: async (content) => {
        await later(1000);
        return content.length;
      },
    });
    const root = defineSuite({ docStringTypes: [slowNote] });
    root.Given("I read this note", { timeout: 300, docString: slowNote }, () => {
      ran = true;
    });
    const failures = await runFeature(root, feature(NOTE));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatch(/timed out/i);
    // Wait past the transformer's delay: the handler must not start after the step was reported.
    await later(1100);
    expect(ran).toBe(false);
  });

  it("does not run its handler when an asynchronous whole-table converter settles after the timeout", async () => {
    let ran = false;
    const slowBoard = defineTableType({
      name: "slowBoard",
      table: async (table) => {
        await later(1000);
        return table.rows().length;
      },
    });
    const root = defineSuite({ tableTypes: [slowBoard] });
    root.Given("I place these orders", { timeout: 300, table: slowBoard }, () => {
      ran = true;
    });
    const failures = await runFeature(root, feature(TABLE));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatch(/timed out/i);
    await later(1100);
    expect(ran).toBe(false);
  });
});

describe("a step on a node outside the feature's chain (global scoping): its table's cell types", () => {
  const lower = defineParameterType({ name: "drinkSize", regexp: /S|M|L/, transformer: (text) => text.toLowerCase() });
  const upperWord = defineParameterType({ name: "drinkSize", regexp: /S|M|L/, transformer: (text) => `size ${text}` });

  it("converts with a type only the step's own node declares", async () => {
    const seen: unknown[] = [];
    const root = defineSuite({});
    const shop = root.group("shop", { parameterTypes: [lower] });
    shop.Given("I place these orders", { table: shop.tableOf({ drink: "string", size: "drinkSize", shots: "int" }) }, ({ table }: any) => {
      seen.push(table.hashes());
    });
    expect(await runFeature(root, feature(TABLE))).toEqual([]);
    expect(seen).toEqual([[{ drink: "Flat White", size: "m", shots: 2 }, { drink: "Latte", size: "l", shots: 1 }]]);
  });

  it("converts with its own node's type, not the feature's chain's type of the same name", async () => {
    const seen: unknown[] = [];
    const root = defineSuite({});
    const shop = root.group("shop", { parameterTypes: [lower] });
    const orders = root.group("orders", { parameterTypes: [upperWord] });
    shop.Given("I place these orders", { table: shop.tableOf({ size: "drinkSize" }) }, ({ table }: any) => {
      seen.push(table.hashes());
    });
    // The feature runs at "orders", whose own `drinkSize` makes "size M"; the step belongs to "shop", whose makes "m".
    expect(await runFeature(root, feature("    Given I place these orders\n      | size |\n      | M    |\n"), orders)).toEqual([]);
    expect(seen).toEqual([[{ size: "m" }]]);
  });

  it("converts a registered table type's columns with its own node's types", async () => {
    const seen: unknown[] = [];
    const sized = defineTableType({ name: "sizedOrders", columns: { size: "drinkSize" as any }, entry: (row: any) => row.size });
    const root = defineSuite({});
    const shop = root.group("shop", { parameterTypes: [lower], tableTypes: [sized] });
    const orders = root.group("orders", { parameterTypes: [upperWord] });
    shop.Given("I place these orders", { table: sized }, ({ table }: any) => {
      seen.push(table.value);
    });
    expect(await runFeature(root, feature("    Given I place these orders\n      | size |\n      | M    |\n"), orders)).toEqual([]);
    expect(seen).toEqual([["m"]]);
  });
});

describe("a converter that reads a fixture through its world", () => {
  const NOTE = '    Given I read this note\n      """\n      Two oat milk, one decaf.\n      """\n';
  const later = (milliseconds: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, milliseconds));
  // The handler of each step below does not name the fixture: only the converter does, through `this`.
  const fixtures = ({ fixture }: any) => ({
    menu: fixture(async () => {
      await later(10);
      return "latte";
    }, { scope: "feature" }),
    till: fixture(() => "till-3", { scope: "feature" }),
  });

  it("gets an asynchronous feature-scoped fixture ready before a registered doc-string transformer runs", async () => {
    const seen: unknown[] = [];
    const tagged = defineDocStringType({
      name: "tagged",
      transformer: function (this: any, content: string) {
        return `${this.app.menu}: ${content}`;
      },
    });
    const root = defineSuite({ docStringTypes: [tagged], fixtures });
    root.Given("I read this note", { docString: tagged }, ({ docString }: any) => {
      seen.push(docString.value);
    });
    expect(await runFeature(root, feature(NOTE))).toEqual([]);
    expect(seen).toEqual(["latte: Two oat milk, one decaf."]);
  });

  it("gets a synchronous fixture too, and an asynchronous one through an inline transformer's world", async () => {
    const seen: unknown[] = [];
    const tagged = defineDocStringType({
      name: "tagged",
      transformer: function (this: any, content: string) {
        return `${this.app.till}: ${content.length}`;
      },
    });
    const root = defineSuite({ docStringTypes: [tagged], fixtures });
    root.Given("I read this note", { docString: tagged }, ({ docString }: any) => {
      seen.push(docString.value);
    });
    expect(await runFeature(root, feature(NOTE))).toEqual([]);
    expect(seen).toEqual(["till-3: 24"]);
  });

  it("gets the fixtures ready before a registered table type's whole-table, row and entry converters run", async () => {
    const seen: unknown[] = [];
    const whole = defineTableType({
      name: "whole",
      table: function (this: any, table: any) {
        return `${this.app.menu}/${table.rows().length}`;
      },
    });
    const perRow = defineTableType({
      name: "perRow",
      row: function (this: any, cells: string[]) {
        return `${this.app.menu}:${cells[0]}`;
      },
    });
    const perEntry = defineTableType({
      name: "perEntry",
      columns: { drink: "string" },
      entry: function (this: any, row: any) {
        return `${this.app.menu}+${row.drink}`;
      },
    });
    const root = defineSuite({ tableTypes: [whole, perRow, perEntry], fixtures });
    const rows = "      | drink      |\n      | Flat White |\n      | Latte      |\n";
    root.Given("a whole table", { table: whole }, ({ table }: any) => void seen.push(table.value));
    root.Given("a row table", { table: perRow }, ({ table }: any) => void seen.push(table.value));
    root.Given("an entry table", { table: perEntry }, ({ table }: any) => void seen.push(table.value));
    const steps = `    Given a whole table\n${rows}    And a row table\n${rows}    And an entry table\n${rows}`;
    expect(await runFeature(root, feature(steps))).toEqual([]);
    expect(seen).toEqual(["latte/2", ["latte:drink", "latte:Flat White", "latte:Latte"], ["latte+Flat White", "latte+Latte"]]);
  });

  it("still does not run the handler when the step ended while the converter's fixtures were being prepared", async () => {
    let ran = false;
    const slowMenu = ({ fixture }: any) => ({
      menu: fixture(async () => {
        await later(1000);
        return "latte";
      }, { scope: "feature" }),
    });
    const tagged = defineDocStringType({
      name: "tagged",
      transformer: function (this: any, content: string) {
        return `${this.app.menu}: ${content}`;
      },
    });
    const root = defineSuite({ docStringTypes: [tagged], fixtures: slowMenu });
    root.Given("I read this note", { timeout: 300, docString: tagged }, () => {
      ran = true;
    });
    const failures = await runFeature(root, feature(NOTE));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatch(/timed out/i);
    await later(1100);
    expect(ran).toBe(false);
  });
});

describe("an optional table or doc string the feature does not give", () => {
  const later = (milliseconds: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, milliseconds));

  it("prepares no fixture for a registered doc-string type's transformer", async () => {
    let built = false;
    let ran = false;
    const tagged = defineDocStringType({
      name: "tagged",
      transformer: function (this: any, content: string) {
        return `${this.app.menu}: ${content}`;
      },
    });
    const root = defineSuite({
      docStringTypes: [tagged],
      fixtures: ({ fixture }: any) => ({
        menu: fixture(async () => {
          built = true;
          await later(1000);
          return "latte";
        }, { scope: "feature" }),
      }),
    });
    root.Given("I read this note", { timeout: 300, docString: tagged.optional() }, () => {
      ran = true;
    });
    expect(await runFeature(root, feature("    Given I read this note\n"))).toEqual([]);
    expect(ran).toBe(true);
    expect(built).toBe(false);
  });

  it("prepares no fixture for a registered table type's converters", async () => {
    let built = false;
    let ran = false;
    const whole = defineTableType({
      name: "whole",
      table: function (this: any, table: any) {
        return `${this.app.menu}/${table.rows().length}`;
      },
    });
    const root = defineSuite({
      tableTypes: [whole],
      fixtures: ({ fixture }: any) => ({
        menu: fixture(async () => {
          built = true;
          await later(1000);
          return "latte";
        }, { scope: "feature" }),
      }),
    });
    root.Given("I place these orders", { timeout: 300, table: whole.optional() }, () => {
      ran = true;
    });
    expect(await runFeature(root, feature("    Given I place these orders\n"))).toEqual([]);
    expect(ran).toBe(true);
    expect(built).toBe(false);
  });

  it("still prepares the fixtures of the converter that the feature does give data to, when only one of the two is given", async () => {
    const seen: unknown[] = [];
    let neverBuilt = false;
    const tagged = defineDocStringType({
      name: "tagged",
      transformer: function (this: any, content: string) {
        return `${this.app.menu}: ${content.length}`;
      },
    });
    const whole = defineTableType({
      name: "whole",
      table: function (this: any) {
        return this.app.never;
      },
    });
    const root = defineSuite({
      docStringTypes: [tagged],
      tableTypes: [whole],
      fixtures: ({ fixture }: any) => ({
        menu: fixture(async () => {
          await later(10);
          return "latte";
        }, { scope: "feature" }),
        never: fixture(() => {
          neverBuilt = true;
          return "never";
        }, { scope: "feature" }),
      }),
    });
    root.Given("I read this note", { docString: tagged, table: whole.optional() }, ({ docString }: any) => {
      seen.push(docString.value);
    });
    expect(await runFeature(root, feature('    Given I read this note\n      """\n      hello\n      """\n'))).toEqual([]);
    expect(seen).toEqual(["latte: 5"]);
    expect(neverBuilt).toBe(false);
  });
});
