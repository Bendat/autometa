import { describe, expect, it } from "vitest";

import { attachDeclaredStepData, detachDeclaredStepData, resolveDeclaredStepData } from "@autometa/executor";
import {
  defineTableType,
  docStringOf,
  isDocStringSpec,
  isTableSpec,
  type SimpleStep,
  type StandardSchemaV1,
} from "@autometa/gherkin";

import type { ScopePlan } from "@autometa/scopes";

import { createGlobalRunner, createRunner } from "../index";

interface World {
  readonly seen: unknown[];
}

function stepOf(options: { dataTable?: string[][]; docString?: { content: string; mediaType?: string } }): SimpleStep {
  return { keyword: "Given ", text: "a step", ...options } as unknown as SimpleStep;
}

function definedSteps(runner: { plan(): ScopePlan<World> }) {
  const plan = runner.plan();
  return [...plan.stepsById.values()];
}

describe("declaring a table and a doc string in step options", () => {
  it("exposes tableOf and docStringOf on the environment", () => {
    const runner = createRunner<World>();
    expect(isTableSpec(runner.tableOf({ n: "int" }))).toBe(true);
    expect(isTableSpec(runner.tableOf())).toBe(true);
    expect(isTableSpec(runner.tableOf.schema({ "~standard": { version: 1, vendor: "t", validate: () => ({ value: {} }) } } as StandardSchemaV1<Record<string, string>, object>))).toBe(true);
    expect(isDocStringSpec(runner.docStringOf())).toBe(true);
    expect(runner.docStringOf).toBe(docStringOf);
  });

  it("registers the declarations on the step", () => {
    const runner = createRunner<World>();
    const table = runner.tableOf({ n: "int" });
    const docString = runner.docStringOf.json();
    runner.feature("F", () => {
      runner.scenario("S", () => {
        runner.Given("a step", () => undefined, { table, transpose: true, docString, tags: ["@t"] });
      });
    });
    const [step] = definedSteps(runner);
    expect(step?.options).toMatchObject({ table, transpose: true, docString, tags: ["@t"] });
  });

  it("gives the handler the typed table as world.table, with the world as this", async () => {
    const runner = createRunner<World>();
    const world: World = { seen: [] };
    runner.feature("F", () => {
      runner.scenario("S", () => {
        runner.Given(
          "I place {int} orders",
          (count, current) => {
            current.seen.push(count, current.table.hashes());
          },
          { table: runner.tableOf({ drink: "string", shots: "int" }) }
        );
        runner.Given(
          "I place orders in a function",
          function () {
            this.seen.push(this.table.column("shots"));
          },
          { table: runner.tableOf({ drink: "string", shots: "int" }) }
        );
      });
    });
    const [withArgs, inFunction] = definedSteps(runner);
    const run = async (
      step: NonNullable<typeof withArgs>,
      args: unknown[],
      gherkin: SimpleStep
    ): Promise<void> => {
      const declared = await resolveDeclaredStepData(step.options, gherkin, runner.parameterRegistry, world);
      attachDeclaredStepData(world, declared);
      try {
        await step.handler(world, ...args);
      } finally {
        detachDeclaredStepData(world);
      }
    };
    const dataTable = [["drink", "shots"], ["Latte", "2"]];
    await run(withArgs as NonNullable<typeof withArgs>, [3], stepOf({ dataTable }));
    await run(inFunction as NonNullable<typeof inFunction>, [], stepOf({ dataTable }));
    expect(world.seen).toEqual([3, [{ drink: "Latte", shots: 2 }], [2]]);
  });

  it("reads a runner parameter type in a cell, and a registered table type", async () => {
    const runner = createRunner<World, { readonly drinkSize: string }>();
    runner.defineParameterType({
      name: "drinkSize",
      pattern: /S|M|L/,
      transform: (value: unknown) => String(value).toLowerCase(),
    });
    const lines = defineTableType({
      name: "lines",
      columns: { size: "string", shots: "int" },
      entry: (row) => `${row.size}x${row.shots}`,
    });
    runner.feature("F", () => {
      runner.scenario("S", () => {
        runner.Given("sizes", () => undefined, { table: runner.tableOf({ size: "drinkSize" }) });
        runner.Given("lines", () => undefined, { table: lines });
      });
    });
    const [sizes, registered] = definedSteps(runner);
    const world: World = { seen: [] };
    const sized = await resolveDeclaredStepData(
      (sizes as NonNullable<typeof sizes>).options,
      stepOf({ dataTable: [["size"], ["M"]] }),
      runner.parameterRegistry,
      world
    );
    expect(sized.table?.hashes()).toEqual([{ size: "m" }]);
    const converted = await resolveDeclaredStepData(
      (registered as NonNullable<typeof registered>).options,
      stepOf({ dataTable: [["size", "shots"], ["L", "2"]] }),
      runner.parameterRegistry,
      world
    );
    expect((converted.table as unknown as { value: unknown }).value).toEqual(["Lx2"]);
  });

  it("keeps tableOf.schema working through the global runner", () => {
    const runner = createGlobalRunner<World>();
    const schema = { "~standard": { version: 1, vendor: "t", validate: () => ({ value: {} }) } } as StandardSchemaV1<Record<string, string>, object>;
    expect(isTableSpec(runner.tableOf.schema(schema))).toBe(true);
    expect(isTableSpec(runner.tableOf({ n: "int" }))).toBe(true);
  });
});
