import { ParameterType, ParameterTypeRegistry } from "@cucumber/cucumber-expressions";
import {
  defineDocStringType,
  defineTableType,
  docStringOf,
  parseGherkin,
  tableOf,
  type SimpleScenario,
  type StandardSchemaV1,
} from "@autometa/gherkin";
import type { FeatureNode, ScenarioExecution } from "@autometa/test-builder";
import type { NormalizedStepOptions, ScopeNode, StepDefinition } from "@autometa/scopes";
import { describe, expect, it, vi } from "vitest";

import { runScenarioExecution } from "../scenario-runner";
import type { ScenarioRunContext } from "../scope-lifecycle";
import { createStepRuntime } from "../runtime/step-data";
import { tryGetStepScope } from "../step-scope";
import { withTimeout } from "../timeouts";

function scopeNode(kind: ScopeNode<unknown>["kind"]): ScopeNode<unknown> {
  return {
    id: `${kind}-id`,
    kind,
    name: kind,
    mode: "default",
    tags: [],
    pending: false,
    steps: [],
    hooks: [],
    children: [],
  };
}

interface StepSpec {
  readonly handler: (world: never) => unknown;
  readonly options?: Partial<NormalizedStepOptions>;
}

function executionFor(source: string, steps: readonly StepSpec[]): ScenarioExecution<unknown> {
  const feature = parseGherkin(source);
  const scenario = feature.elements[0] as SimpleScenario;
  const definitions: StepDefinition<unknown>[] = steps.map((step, index) => ({
    id: `step-${index}`,
    keyword: "Given",
    expression: scenario.steps[index]?.text ?? "",
    handler: step.handler as StepDefinition<unknown>["handler"],
    options: { tags: [], mode: "default", ...step.options },
  }));
  const scenarioScope = scopeNode("scenario");
  const featureScope = scopeNode("feature");
  const featureNode: FeatureNode<unknown> = {
    type: "feature",
    name: "Feature",
    keyword: "Feature",
    feature: {} as never,
    scope: featureScope,
    scenarios: [],
    scenarioOutlines: [],
    rules: [],
    background: undefined,
    listExecutables: () => [],
  };
  return {
    id: "scenario-1",
    type: "scenario",
    name: scenario.name,
    keyword: "Scenario",
    qualifiedName: scenario.name,
    tags: [],
    mode: "default",
    pending: false,
    pendingReason: undefined,
    feature: featureNode,
    scope: scenarioScope,
    summary: {
      id: "summary-1",
      scenario: scenarioScope,
      feature: featureScope,
      ancestors: [],
      steps: [],
    },
    gherkin: {} as never,
    gherkinSteps: scenario.steps as never,
    steps: definitions,
    ancestors: [],
    result: { status: "pending" },
    markPassed: vi.fn(),
    markFailed: vi.fn(),
    markSkipped: vi.fn(),
    markPending: vi.fn(),
    reset: vi.fn(),
    rule: undefined,
    outline: undefined,
  } as unknown as ScenarioExecution<unknown>;
}

function registry(): ParameterTypeRegistry {
  const parameterTypes = new ParameterTypeRegistry();
  parameterTypes.defineParameterType(
    new ParameterType<"S" | "M" | "L">("drinkSize", /S|M|L/, null, (text: string) => text as "S" | "M" | "L")
  );
  parameterTypes.defineParameterType(
    new ParameterType<Promise<string>>("shout", /[a-z]+/, null, async (text: string) => text.toUpperCase())
  );
  parameterTypes.defineParameterType(
    new ParameterType<unknown>("whoami", /.*/, null, function (this: { name: string }) {
      return this.name;
    })
  );
  parameterTypes.defineParameterType(
    new ParameterType<undefined | string>("blankable", /.*/, null, (text: string) =>
      text === "" ? undefined : text
    )
  );
  parameterTypes.defineParameterType(
    new ParameterType<Promise<string>>("stalls", /.*/, null, () => new Promise<string>(() => undefined))
  );
  parameterTypes.defineParameterType(
    new ParameterType<string>("registers", /.*/, null, (text: string) => {
      tryGetStepScope()?.onStepEnd(() => {
        onConversionFinalizer();
      });
      return text;
    })
  );
  parameterTypes.defineParameterType(
    new ParameterType<Promise<string> | string>("gated", /.*/, null, function (this: unknown, text: string) {
      gate.calls.push(text);
      gate.worldsSeen.push(this);
      if (gate.calls.length === 1) {
        return new Promise<string>((resolve) => {
          gate.release = () => resolve(text);
        });
      }
      return text;
    })
  );
  return parameterTypes;
}

const onConversionFinalizer = vi.fn();

/** A "gated" cell type: the first cell waits for `release()`, later ones are recorded. */
const gate = {
  calls: [] as string[],
  worldsSeen: [] as unknown[],
  release: (() => undefined) as () => void,
  reset(): void {
    this.calls = [];
    this.worldsSeen = [];
  },
};

function contextFor(world: unknown): ScenarioRunContext<unknown> {
  return {
    world,
    parameterRegistry: registry(),
    beforeStepHooks: [],
    afterStepHooks: [],
    invokeHooks: vi.fn(async () => undefined),
  };
}

function schemaOf<Output>(check: (value: unknown) => Output): StandardSchemaV1<unknown, Output> {
  return {
    "~standard": {
      version: 1,
      vendor: "test",
      validate: (value: unknown) => {
        try {
          return { value: check(value) };
        } catch (error) {
          return { issues: [{ message: (error as Error).message }] };
        }
      },
    },
  };
}

interface TableOnWorld {
  readonly height: number;
  readonly value: unknown;
  raw(): string[][];
  hashes(): Record<string, unknown>[];
  column(name: string): unknown[];
  hashesBy(name: string): unknown;
}

interface DocStringOnWorld {
  readonly content: string;
  readonly contentType: string | undefined;
  readonly value: unknown;
}

type World = Record<string, unknown> & { table: TableOnWorld; docString: DocStringOnWorld };

const ORDERS = `
Feature: Typed tables
  Scenario: Orders
    Given these orders
      | drink      | size | shots |
      | Flat White | M    | 2     |
      | Latte      | L    | 1     |
    And a step without arguments
`;

describe("a step that declares a table (DT4, DT5)", () => {
  it("puts the typed table on the world, and removes it after the step", async () => {
    const world = {} as World;
    const seen: Record<string, unknown> = {};
    await runScenarioExecution(
      executionFor(ORDERS, [
        {
          handler: (current: World) => {
            seen["hashes"] = current.table.hashes();
            seen["column"] = current.table.column("shots");
            seen["keyed"] = current.table.hashesBy("drink");
            seen["raw"] = current.table.raw();
            seen["viaRuntime"] = createStepRuntime(current).requireDataTable().hashes();
          },
          options: {
            table: tableOf({ drink: "string", size: "drinkSize", shots: "int" } as never),
          },
        },
        {
          handler: (current: World) => {
            seen["next"] = "table" in current;
          },
        },
      ]),
      contextFor(world)
    );
    expect(seen["hashes"]).toEqual([
      { drink: "Flat White", size: "M", shots: 2 },
      { drink: "Latte", size: "L", shots: 1 },
    ]);
    expect(seen["column"]).toEqual([2, 1]);
    expect(seen["keyed"]).toEqual({
      "Flat White": { drink: "Flat White", size: "M", shots: 2 },
      Latte: { drink: "Latte", size: "L", shots: 1 },
    });
    expect(seen["raw"]).toEqual([
      ["drink", "size", "shots"],
      ["Flat White", "M", "2"],
      ["Latte", "L", "1"],
    ]);
    // The runtime's untyped DataTable still reads the same table as strings.
    expect(seen["viaRuntime"]).toEqual([
      { drink: "Flat White", size: "M", shots: "2" },
      { drink: "Latte", size: "L", shots: "1" },
    ]);
    expect(seen["next"]).toBe(false);
  });

  it("shadows a property the world has under that name, and restores it", async () => {
    const world = { table: "the world's own table" } as unknown as World;
    const seen: unknown[] = [];
    await runScenarioExecution(
      executionFor(ORDERS, [
        {
          handler: (current: World) => seen.push(current.table.height),
          options: { table: tableOf() },
        },
        { handler: (current: World) => seen.push(current.table) },
      ]),
      contextFor(world)
    );
    expect(seen).toEqual([3, "the world's own table"]);
  });

  it("leaves a step that declares nothing as it was: no table on the world, runtime still works", async () => {
    const world = {} as World;
    const seen: Record<string, unknown> = {};
    await runScenarioExecution(
      executionFor(ORDERS, [
        {
          handler: (current: World) => {
            seen["onWorld"] = "table" in current;
            seen["viaRuntime"] = createStepRuntime(current).requireDataTable().raw().length;
          },
        },
        { handler: () => undefined },
      ]),
      contextFor(world)
    );
    expect(seen).toEqual({ onWorld: false, viaRuntime: 3 });
  });

  it("fails the step with AM2301 when a required table is missing, and runs it when optional", async () => {
    const source = `
Feature: No table
  Scenario: Missing
    Given a step with no table
`;
    const handler = vi.fn();
    await expect(
      runScenarioExecution(
        executionFor(source, [{ handler, options: { table: tableOf({ drink: "string" }) } }]),
        contextFor({})
      )
    ).rejects.toThrow(/AM2301: The step declares a table, but this step has none/);
    expect(handler).not.toHaveBeenCalled();

    let seen: unknown = "unset";
    await runScenarioExecution(
      executionFor(source, [
        {
          handler: (current: World) => {
            seen = current.table;
          },
          options: { table: tableOf({ drink: "string" }).optional() },
        },
      ]),
      contextFor({})
    );
    expect(seen).toBeUndefined();
  });

  it("names the cell that does not fit, and does not run the handler", async () => {
    const source = `
Feature: Bad cell
  Scenario: Wrong size
    Given these orders
      | drink | size |
      | Latte | XL   |
`;
    const handler = vi.fn();
    const failure = runScenarioExecution(
      executionFor(source, [
        { handler, options: { table: tableOf({ drink: "string", size: "drinkSize" } as never) } },
      ]),
      contextFor({})
    );
    await expect(failure).rejects.toThrow(
      /AM2305: Cell 'XL' in column 'size' \(row 1\) does not match \{drinkSize\}; a cell is matched as a whole\./
    );
    expect(handler).not.toHaveBeenCalled();
  });
});

describe("cell parameter types (DT14)", () => {
  const source = (cell: string) => `
Feature: Cells
  Scenario: One cell
    Given a table
      | value |
      | ${cell} |
`;

  async function read(cell: string, type: string): Promise<unknown> {
    let value: unknown;
    await runScenarioExecution(
      executionFor(source(cell), [
        {
          handler: (current: World) => {
            value = current.table.hashes()[0].value;
          },
          options: { table: tableOf({ value: type } as never) },
        },
      ]),
      contextFor({ name: "the world" })
    );
    return value;
  }

  it("matches the whole cell", async () => {
    expect(await read("M", "drinkSize")).toBe("M");
    await expect(read("XM", "drinkSize")).rejects.toThrow(/AM2305: Cell 'XM'/);
    await expect(read("MM", "drinkSize")).rejects.toThrow(/AM2305: Cell 'MM'/);
    await expect(read("12abc", "int")).rejects.toThrow(/AM2305/);
  });

  it("converts the built-in types like step text does", async () => {
    expect(await read("12", "int")).toBe(12);
    expect(await read("-3", "int")).toBe(-3);
    expect(await read("1.5", "float")).toBe(1.5);
    expect(await read("9007199254740993", "biginteger")).toBe(9007199254740993n);
  });

  it("takes the cell's text as it is for string, word and the anonymous type", async () => {
    // {string} needs quotes in step text. In a cell it does not, and quotes are kept.
    expect(await read("Flat White", "string")).toBe("Flat White");
    expect(await read('"quoted"', "string")).toBe('"quoted"');
    expect(await read("anything at all", "")).toBe("anything at all");
    expect(await read("latte", "word")).toBe("latte");
    await expect(read("two words", "word")).rejects.toThrow(/AM2305: Cell 'two words'/);
  });

  it("awaits an asynchronous transformer and gives it the world as this", async () => {
    expect(await read("abc", "shout")).toBe("ABC");
    expect(await read("anything", "whoami")).toBe("the world");
  });

  it("reports a parameter type the runner does not know", async () => {
    await expect(read("x", "nope")).rejects.toThrow(
      /AM2305: Unknown parameter type \{nope\} in column 'value'/
    );
  });
});

describe("transpose (DT8)", () => {
  const source = `
Feature: Vertical
  Scenario: Key and value
    Given an order described vertically
      | size  | M |
      | shots | 2 |
`;

  it("reads a vertical table through the same spec", async () => {
    let rows: unknown;
    let raw: unknown;
    await runScenarioExecution(
      executionFor(source, [
        {
          handler: (current: World) => {
            rows = current.table.hashes();
            raw = current.table.raw();
          },
          options: {
            table: tableOf({ size: "drinkSize", shots: "int" } as never),
            transpose: true,
          },
        },
      ]),
      contextFor({})
    );
    expect(rows).toEqual([{ size: "M", shots: 2 }]);
    expect(raw).toEqual([
      ["size", "shots"],
      ["M", "2"],
    ]);
  });

  it("fails without transpose, because the keys are not in the first row", async () => {
    await expect(
      runScenarioExecution(
        executionFor(source, [
          { handler: vi.fn(), options: { table: tableOf({ size: "drinkSize", shots: "int" } as never) } },
        ]),
        contextFor({})
      )
    ).rejects.toThrow(/AM2303/);
  });
});

describe("empty cells (DT9)", () => {
  const source = `
Feature: Empty
  Scenario: Blanks
    Given a table
      | name | shots | note |
      | Lou  |       |      |
`;

  it("keeps an untyped or string empty cell as an empty string, and gives undefined for an optional one", async () => {
    let rows: unknown;
    await runScenarioExecution(
      executionFor(source, [
        {
          handler: (current: World) => {
            rows = current.table.hashes();
          },
          options: {
            table: tableOf({
              name: "string",
              shots: { type: "int", optional: true },
              note: "string",
            } as never),
          },
        },
      ]),
      contextFor({})
    );
    expect(rows).toEqual([{ name: "Lou", shots: undefined, note: "" }]);
  });

  it("is an error naming the cell in a required typed column", async () => {
    await expect(
      runScenarioExecution(
        executionFor(source, [
          { handler: vi.fn(), options: { table: tableOf({ name: "string", shots: "int", note: "string" }) } },
        ]),
        contextFor({})
      )
    ).rejects.toThrow(/AM2306: Cell '' in column 'shots' \(row 1\) is empty, and the column is required/);
  });

  it("lets a parameter type that accepts a blank map it", async () => {
    let rows: unknown;
    await runScenarioExecution(
      executionFor(source, [
        {
          handler: (current: World) => {
            rows = current.table.hashes();
          },
          options: {
            table: tableOf({ name: "string", shots: "blankable", note: "blankable" } as never),
          },
        },
      ]),
      contextFor({})
    );
    expect(rows).toEqual([{ name: "Lou", shots: undefined, note: undefined }]);
  });
});

describe("registered table types (DT6, value form)", () => {
  class OrderLine {
    constructor(
      readonly drink: string,
      readonly shots: number
    ) {}
  }
  const orderLine = defineTableType({
    name: "orderLine",
    columns: { drink: "string", shots: "int" },
    entry: (row) => new OrderLine(row.drink, row.shots),
  });

  it("gives table.value, converting each row with the entry function before the handler", async () => {
    const source = `
Feature: Lines
  Scenario: Lines
    Given order lines
      | drink      | shots |
      | Flat White | 2     |
      | Latte      | 1     |
`;
    let value: unknown;
    await runScenarioExecution(
      executionFor(source, [
        {
          handler: (current: World) => {
            value = current.table.value;
          },
          options: { table: orderLine },
        },
      ]),
      contextFor({})
    );
    expect(value).toEqual([new OrderLine("Flat White", 2), new OrderLine("Latte", 1)]);
    expect((value as OrderLine[])[0]).toBeInstanceOf(OrderLine);
  });

  it("fails the step with AM3302 when the converter throws", async () => {
    const source = `
Feature: Lines
  Scenario: Bad line
    Given order lines
      | drink | shots |
      | Latte | 9     |
`;
    const strict = defineTableType({
      name: "strict",
      columns: { drink: "string", shots: "int" },
      entry: (row) => {
        if (row.shots > 3) {
          throw new Error("at most 3 shots");
        }
        return row;
      },
    });
    await expect(
      runScenarioExecution(
        executionFor(source, [{ handler: vi.fn(), options: { table: strict } }]),
        contextFor({})
      )
    ).rejects.toThrow(/AM3302: The table type 'strict' failed to convert row 1: at most 3 shots/);
  });
});

describe("a step that declares a doc string (DT12)", () => {
  const source = `
Feature: Doc strings
  Scenario: JSON
    Given an order
      """json
      { "drink": "Latte", "shots": 2 }
      """
    And a step without arguments
`;

  it("gives content, contentType and a typed value", async () => {
    const world = {} as World;
    const seen: Record<string, unknown> = {};
    const Order = schemaOf((value) => {
      const order = value as { drink: string; shots: number };
      if (typeof order.drink !== "string") {
        throw new Error("drink must be text");
      }
      return order;
    });
    await runScenarioExecution(
      executionFor(source, [
        {
          handler: (current: World) => {
            seen["content"] = current.docString.content;
            seen["contentType"] = current.docString.contentType;
            seen["value"] = current.docString.value;
          },
          options: { docString: docStringOf.json(Order) },
        },
        {
          handler: (current: World) => {
            seen["next"] = "docString" in current;
          },
        },
      ]),
      contextFor(world)
    );
    expect(seen["content"]).toBe('{ "drink": "Latte", "shots": 2 }');
    expect(seen["contentType"]).toBe("json");
    expect(seen["value"]).toEqual({ drink: "Latte", shots: 2 });
    expect(seen["next"]).toBe(false);
  });

  it("fails with AM2310 when the content type differs, and AM2309 when the doc string is missing", async () => {
    await expect(
      runScenarioExecution(
        executionFor(source, [
          { handler: vi.fn(), options: { docString: docStringOf({ contentType: "xml" }) } },
          { handler: vi.fn() },
        ]),
        contextFor({})
      )
    ).rejects.toThrow(/AM2310: The step's doc string is "json", but the step expects "xml"/);

    const none = `
Feature: None
  Scenario: Nothing
    Given an order
`;
    await expect(
      runScenarioExecution(
        executionFor(none, [{ handler: vi.fn(), options: { docString: docStringOf() } }]),
        contextFor({})
      )
    ).rejects.toThrow(/AM2309/);
  });

  it("converts with a registered doc-string type", async () => {
    const receipt = defineDocStringType({
      name: "receipt",
      transformer: (content) => ({ lines: content.split("\n").length }),
    });
    let value: unknown;
    await runScenarioExecution(
      executionFor(source, [
        {
          handler: (current: World) => {
            value = current.docString.value;
          },
          options: { docString: receipt },
        },
        { handler: () => undefined },
      ]),
      contextFor({})
    );
    expect(value).toEqual({ lines: 1 });
  });
});

describe("a step that declares both a table and a doc string (DT13)", () => {
  const tableFirst = `
Feature: Both
  Scenario: Table first
    Given an order with a note
      | drink |
      | Latte |
      """
      Extra hot.
      """
`;
  const docStringFirst = `
Feature: Both
  Scenario: Doc string first
    Given an order with a note
      """
      Extra hot.
      """
      | drink |
      | Latte |
`;

  it.each([
    ["table first", tableFirst],
    ["doc string first", docStringFirst],
  ])("gives both, whichever is written first (%s)", async (_label, source) => {
    const seen: Record<string, unknown> = {};
    await runScenarioExecution(
      executionFor(source, [
        {
          handler: (current: World) => {
            seen["drinks"] = current.table.column("drink");
            seen["note"] = current.docString.content;
          },
          options: { table: tableOf({ drink: "string" }), docString: docStringOf() },
        },
      ]),
      contextFor({})
    );
    expect(seen).toEqual({ drinks: ["Latte"], note: "Extra hot." });
  });

  it("checks each on its own: a missing doc string fails even though the table is fine", async () => {
    const onlyTable = `
Feature: Both
  Scenario: Table only
    Given an order with a note
      | drink |
      | Latte |
`;
    await expect(
      runScenarioExecution(
        executionFor(onlyTable, [
          {
            handler: vi.fn(),
            options: { table: tableOf({ drink: "string" }), docString: docStringOf() },
          },
        ]),
        contextFor({})
      )
    ).rejects.toThrow(/AM2309/);

    let seen: unknown = "unset";
    await runScenarioExecution(
      executionFor(onlyTable, [
        {
          handler: (current: World) => {
            seen = [current.table.column("drink"), current.docString];
          },
          options: { table: tableOf({ drink: "string" }), docString: docStringOf().optional() },
        },
      ]),
      contextFor({})
    );
    expect(seen).toEqual([["Latte"], undefined]);
  });
});

describe("conversion runs inside the step's timed scope", () => {
  const STALLED = `
Feature: Stalls
  Scenario: A conversion that never ends
    Given a stalled table
      | drink |
      | Latte |
`;

  it("fails a step whose async cell transformer stalls with the step timeout, and skips the handler", async () => {
    const handler = vi.fn();
    const error = await runScenarioExecution(
      executionFor(STALLED, [
        {
          handler,
          options: { table: tableOf({ drink: "stalls" }), timeout: "20ms" } as never,
        },
      ]),
      contextFor({})
    ).then(
      () => undefined,
      (thrown: unknown) => thrown as Error
    );
    expect(error?.message).toMatch(/timed out after 20ms/);
    expect(handler).not.toHaveBeenCalled();
  });

  it("bounds a stalled table type converter and a stalled doc-string transformer too", async () => {
    const stalledTableType = defineTableType({
      name: "stalledLines",
      columns: { drink: "string" },
      entry: () => new Promise<string>(() => undefined),
    });
    const stalledDocString = defineDocStringType({
      name: "stalledText",
      transformer: () => new Promise<string>(() => undefined),
    });
    const source = `
Feature: Stalls
  Scenario: A conversion that never ends
    Given a stalled table
      | drink |
      | Latte |
    And a stalled doc string
      """
      text
      """
`;
    for (const [index, options] of [
      { table: stalledTableType, timeout: "20ms" },
      { docString: stalledDocString, timeout: "20ms" },
    ].entries()) {
      const steps: StepSpec[] = [
        { handler: vi.fn(), options: options as never },
        { handler: vi.fn() },
      ];
      if (index === 1) {
        steps.reverse();
      }
      await expect(
        runScenarioExecution(executionFor(source, steps), contextFor({}))
      ).rejects.toThrow(/timed out after 20ms/);
    }
  });

  it("runs a step-end finalizer registered by a transformer during conversion", async () => {
    onConversionFinalizer.mockClear();
    const seen: unknown[] = [];
    await runScenarioExecution(
      executionFor(STALLED, [
        {
          handler: (current: World) => {
            seen.push(current.table.column("drink"));
            // the finalizer waits for the end of the step
            expect(onConversionFinalizer).not.toHaveBeenCalled();
          },
          options: { table: tableOf({ drink: "registers" }) },
        },
      ]),
      contextFor({})
    );
    expect(seen).toEqual([["Latte"]]);
    expect(onConversionFinalizer).toHaveBeenCalledTimes(1);
  });

  it("runs the finalizer when conversion fails, and the failure keeps its AM code", async () => {
    onConversionFinalizer.mockClear();
    const source = `
Feature: Fails
  Scenario: Second cell does not fit
    Given a table
      | drink | size |
      | Latte | XL   |
`;
    await expect(
      runScenarioExecution(
        executionFor(source, [
          {
            handler: vi.fn(),
            options: { table: tableOf({ drink: "registers", size: "drinkSize" }) },
          },
        ]),
        contextFor({})
      )
    ).rejects.toThrow(/AM2305/);
    expect(onConversionFinalizer).toHaveBeenCalledTimes(1);
  });

  it("does not leave the table on the world when a timed-out conversion finishes later", async () => {
    let release: (value: string) => void = () => undefined;
    const slow = defineTableType({
      name: "slowLines",
      columns: { drink: "string" },
      entry: () =>
        new Promise<string>((resolve) => {
          release = resolve;
        }),
    });
    const world: Record<string, unknown> = {};
    await expect(
      runScenarioExecution(
        executionFor(STALLED, [{ handler: vi.fn(), options: { table: slow, timeout: "20ms" } as never }]),
        contextFor(world)
      )
    ).rejects.toThrow(/timed out/);
    release("late");
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect("table" in world).toBe(false);
  });
});

describe("declared data leaves the world when an after-step hook fails", () => {
  const SOURCE = `
Feature: Teardown
  Scenario: A hook fails
    Given a table and a doc string
      | drink |
      | Latte |
      """
      note
      """
`;

  /** A context whose after-step hooks run `afterStep`; before-step hooks do nothing. */
  function contextWithAfterStep(world: unknown, afterStep: () => Promise<void>): ScenarioRunContext<unknown> {
    const afterStepHooks = [{}] as never;
    return {
      ...contextFor(world),
      afterStepHooks,
      invokeHooks: vi.fn(async (hooks: unknown) => {
        if (hooks === afterStepHooks) {
          await afterStep();
        }
      }),
    };
  }

  function worldWithShadowedMembers(): Record<string, unknown> {
    const world: Record<string, unknown> = {};
    // the world already has its own `table` and `docString`: the step shadows them
    Object.defineProperty(world, "table", { value: "world's own table", enumerable: true, configurable: true, writable: true });
    Object.defineProperty(world, "docString", { value: "world's own doc string", enumerable: true, configurable: true, writable: true });
    return world;
  }

  async function failureOfRun(world: unknown, afterStep: () => Promise<void>): Promise<Error> {
    const seenByStep: unknown[] = [];
    const error = await runScenarioExecution(
      executionFor(SOURCE, [
        {
          handler: (current: World) => {
            seenByStep.push(current.table.column("drink"), current.docString.content);
          },
          options: { table: tableOf({ drink: "string" }), docString: docStringOf() },
        },
      ]),
      contextWithAfterStep(world, afterStep)
    ).then(
      () => undefined,
      (thrown: unknown) => thrown as Error
    );
    expect(seenByStep).toEqual([["Latte"], "note"]);
    return error as Error;
  }

  it("detaches the table and doc string and restores what they shadowed when the hook throws", async () => {
    const world = worldWithShadowedMembers();
    const error = await failureOfRun(world, async () => {
      throw new Error("after-step hook failed");
    });
    expect(error.message).toBe("after-step hook failed");
    // what an after-scenario hook would see
    expect(world.table).toBe("world's own table");
    expect(world.docString).toBe("world's own doc string");
  });

  it("detaches them when the hook times out", async () => {
    const world = worldWithShadowedMembers();
    const error = await failureOfRun(world, () =>
      withTimeout("hook", "slow after-step hook", 20, () => new Promise<void>(() => undefined))
    );
    expect(error.message).toMatch(/timed out after 20ms/);
    expect(world.table).toBe("world's own table");
    expect(world.docString).toBe("world's own doc string");
  });

  it("leaves no table or doc string behind on a world that had none", async () => {
    const world: Record<string, unknown> = {};
    await failureOfRun(world, async () => {
      throw new Error("after-step hook failed");
    });
    expect("table" in world).toBe(false);
    expect("docString" in world).toBe(false);
  });

  it("detaches them when the handler fails and the hook then fails as well", async () => {
    const world = worldWithShadowedMembers();
    const error = await runScenarioExecution(
      executionFor(SOURCE, [
        {
          handler: () => {
            throw new Error("handler failed");
          },
          options: { table: tableOf({ drink: "string" }), docString: docStringOf() },
        },
      ]),
      contextWithAfterStep(world, async () => {
        throw new Error("after-step hook failed");
      })
    ).then(
      () => undefined,
      (thrown: unknown) => thrown as Error
    );
    expect(error).toBeInstanceOf(Error);
    expect(world.table).toBe("world's own table");
    expect(world.docString).toBe("world's own doc string");
  });
});

describe("conversion stops when the step has ended", () => {
  function tableOfRows(count: number): string {
    const rows = Array.from({ length: count }, (_, index) => `      | row${index + 1} |`).join("\n");
    return `
Feature: Cancel
  Scenario: The first converter outlives the step
    Given a table
      | drink |
${rows}
`;
  }

  async function runTimedOut(source: string, options: Record<string, unknown>, world: unknown) {
    gate.reset();
    return runScenarioExecution(
      executionFor(source, [{ handler: vi.fn(), options: { ...options, timeout: "20ms" } as never }]),
      contextFor(world)
    ).then(
      () => undefined,
      (thrown: unknown) => thrown as Error
    );
  }

  /** Lets the abandoned conversion run on, as a real one would when its work finishes late. */
  async function releaseAndSettle(): Promise<void> {
    gate.release();
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  it("does not call the converter for the second row once the step has timed out", async () => {
    const world: Record<string, unknown> = {};
    const error = await runTimedOut(tableOfRows(2), { table: tableOf({ drink: "gated" }) }, world);
    expect(error?.message).toMatch(/timed out after 20ms/);
    expect(gate.calls).toEqual(["row1"]);
    await releaseAndSettle();
    expect(gate.calls).toEqual(["row1"]);
    expect("table" in world).toBe(false);
  });

  it("stops a many-row table at the first converter, and every column after it", async () => {
    const world: Record<string, unknown> = {};
    const error = await runTimedOut(tableOfRows(50), { table: tableOf({ drink: "gated" }) }, world);
    expect(error?.message).toMatch(/timed out after 20ms/);
    await releaseAndSettle();
    expect(gate.calls).toEqual(["row1"]);
    expect("table" in world).toBe(false);
  });

  it("does not run a row-type or table-type converter after the timeout", async () => {
    const converted: string[] = [];
    const lines = defineTableType({
      name: "gatedLines",
      columns: { drink: "gated" },
      entry: (row) => {
        converted.push(row.drink);
        return row.drink;
      },
    });
    const world: Record<string, unknown> = {};
    await runTimedOut(tableOfRows(3), { table: lines }, world);
    await releaseAndSettle();
    // the first cell never finished before the timeout, so no entry converter ran at all
    expect(gate.calls).toEqual(["row1"]);
    expect(converted).toEqual([]);
    expect("table" in world).toBe(false);
  });

  it("does not run the row-type converter for later rows", async () => {
    let release: () => void = () => undefined;
    const calls: string[][] = [];
    const rows = defineTableType({
      name: "slowRows",
      row: (cells) => {
        calls.push(cells);
        if (calls.length === 1) {
          return new Promise<string>((resolve) => {
            release = () => resolve("first");
          });
        }
        return "later";
      },
    });
    const world: Record<string, unknown> = {};
    await expect(
      runScenarioExecution(
        executionFor(tableOfRows(3), [{ handler: vi.fn(), options: { table: rows, timeout: "20ms" } as never }]),
        contextFor(world)
      )
    ).rejects.toThrow(/timed out/);
    release();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(calls).toHaveLength(1);
    expect("table" in world).toBe(false);
  });

  it("does not run a doc-string transformer after the table converter outlived the timeout", async () => {
    const transformed: string[] = [];
    const note = defineDocStringType({
      name: "note",
      transformer: (text) => {
        transformed.push(text);
        return text;
      },
    });
    const source = `
Feature: Cancel
  Scenario: A table and a doc string
    Given a table and a doc string
      | drink |
      | row1  |
      | row2  |
      """
      note
      """
`;
    const world: Record<string, unknown> = {};
    await runTimedOut(source, { table: tableOf({ drink: "gated" }), docString: note }, world);
    await releaseAndSettle();
    expect(gate.calls).toEqual(["row1"]);
    expect(transformed).toEqual([]);
    expect("table" in world).toBe(false);
    expect("docString" in world).toBe(false);
  });

  it("does not report the cancelled conversion as a second failure", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      const error = await runTimedOut(tableOfRows(2), { table: tableOf({ drink: "gated" }) }, {});
      expect(error?.message).toMatch(/timed out after 20ms/);
      await releaseAndSettle();
      await new Promise((resolve) => setTimeout(resolve, 5));
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
    expect(unhandled).toEqual([]);
  });
});
