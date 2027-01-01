import { EventDispatcher, type TestEvent } from "@autometa/events";
import { describe, expect, it } from "vitest";

import type { CompletedIteration } from "./driver";
import { createLoadRuntime, type IterationResult, type LoadScenario } from "./load-runtime";
import { bucketOf } from "./histogram";
import { operationKey } from "@autometa/messages/internal";
import { errorSignature, LoadMeasurements, type StepDefinitionInfo } from "./measurements";

/** A step event as the executor sends it: `definition` is the id of the definition that matched. */
const stepEvent = (
  type: "step.started" | "step.completed",
  index: number,
  keyword: string,
  text: string,
  definition: string,
  durationMs = 0,
  status = "passed"
) =>
  ({
    type,
    step: { id: `s${index}`, keyword, text },
    metadata: { index, definitionId: definition, ...(type === "step.completed" ? { status, durationMs } : {}) },
  }) as unknown as TestEvent;

const stepCompleted = (index: number, keyword: string, text: string, definition: string, durationMs: number, status = "passed") =>
  stepEvent("step.completed", index, keyword, text, definition, durationMs, status);

/** The definitions the tests' steps match: the stock step is set-up. */
const definitions: Record<string, StepDefinitionInfo> = {
  stock: { expression: "{word} is in stock", setUp: true },
  order: { expression: "I order an {word}", setUp: false },
  lookup: { expression: "the order can be looked up", setUp: false },
};
const definitionOf = (id: string) => definitions[id];

const exchange = (record: Record<string, unknown>) =>
  ({
    type: "attachment",
    mediaType: "application/vnd.autometa.http-exchange+json",
    encoding: "identity",
    body: JSON.stringify({ version: 1, attempts: 1, params: { query: [], header: [] }, ...record }),
  }) as unknown as TestEvent;

/** A scenario whose body sends `events` through `dispatcher`, as the executor would, then throws `fail` if given. */
const scenarioSending = (
  dispatcher: EventDispatcher,
  events: readonly TestEvent[] | (() => readonly TestEvent[]),
  fail?: Error
) => {
  const load = createLoadRuntime();
  load.runtime.suite("Feature: Ordering", () => {
    load.runtime.test("Order a drink", async () => {
      for (const event of typeof events === "function" ? events() : events) {
        // eslint-disable-next-line no-await-in-loop
        await dispatcher.dispatch(event);
      }
      if (fail) throw fail;
    });
  });
  return { load, scenario: load.scenarios()[0] as LoadScenario };
};

const completed = (
  scenario: LoadScenario,
  result: IterationResult,
  timing: { latencyMs: number; serviceMs: number; late?: boolean }
): CompletedIteration<LoadScenario, IterationResult> => ({
  item: scenario,
  vu: 1,
  dueAt: 0,
  startedAt: timing.latencyMs - timing.serviceMs,
  endedAt: timing.latencyMs,
  latencyMs: timing.latencyMs,
  serviceMs: timing.serviceMs,
  late: timing.late ?? false,
  result,
});

describe("what a load measures", () => {
  it("times every step of a timed iteration, the Given included, and marks a set-up definition's steps", async () => {
    const dispatcher = EventDispatcher.create();
    const measurements = new LoadMeasurements({ definitionOf });
    const stop = measurements.listen(dispatcher);
    const { load, scenario } = scenarioSending(dispatcher, [
      stepCompleted(0, "Given ", "espresso is in stock", "stock", 3),
      stepCompleted(1, "When ", "I order an espresso", "order", 12),
      stepCompleted(2, "Then ", "the order can be looked up", "lookup", 4),
    ]);
    for (let n = 0; n < 3; n += 1) {
      // eslint-disable-next-line no-await-in-loop
      await load.iterate(scenario, { vu: 1, timed: true });
    }
    // A warm-up iteration is not measured.
    await load.iterate(scenario, { vu: 0, timed: false });
    stop();
    const { steps } = measurements.figures();
    expect(steps.map((s) => [s.index, s.keyword, s.text, s.definition, s.setUp, s.latency.count])).toEqual([
      [0, "Given", "espresso is in stock", "{word} is in stock", true, 3],
      [1, "When", "I order an espresso", "I order an {word}", false, 3],
      [2, "Then", "the order can be looked up", "the order can be looked up", false, 3],
    ]);
    expect(steps[1]?.latency.min).toBe(12);
  });

  it("times a Given like any step when its definition is not set-up", async () => {
    const dispatcher = EventDispatcher.create();
    const measurements = new LoadMeasurements();
    const stop = measurements.listen(dispatcher);
    const { load, scenario } = scenarioSending(dispatcher, [stepCompleted(0, "Given ", "an order is placed", "place", 9)]);
    await load.iterate(scenario, { vu: 1, timed: true });
    stop();
    expect(measurements.figures().steps).toEqual([
      expect.objectContaining({ keyword: "Given", text: "an order is placed", setUp: false }),
    ]);
  });

  it("takes no sample of a step that was skipped, as one after a failed step is", async () => {
    const dispatcher = EventDispatcher.create();
    const measurements = new LoadMeasurements({ definitionOf });
    const stop = measurements.listen(dispatcher);
    let attempt = 0;
    const { load, scenario } = scenarioSending(dispatcher, () =>
      (attempt += 1) === 1
        ? [stepCompleted(0, "When ", "I order an espresso", "order", 9), stepCompleted(1, "Then ", "the order can be looked up", "lookup", 4)]
        : [
            stepCompleted(0, "When ", "I order an espresso", "order", 5, "failed"),
            stepCompleted(1, "Then ", "the order can be looked up", "lookup", 0, "skipped"),
          ]
    );
    await load.iterate(scenario, { vu: 1, timed: true });
    await load.iterate(scenario, { vu: 1, timed: true });
    stop();
    // The look-up ran once: its skip is no 0 ms sample, and no error.
    const lookup = measurements.figures().steps.find((step) => step.definition === "the order can be looked up");
    expect(lookup).toMatchObject({ latency: expect.objectContaining({ count: 1, min: 4 }), errors: 0 });
  });

  it("makes no entry for a step that was only ever skipped", async () => {
    const dispatcher = EventDispatcher.create();
    const measurements = new LoadMeasurements({ definitionOf });
    const stop = measurements.listen(dispatcher);
    const { load, scenario } = scenarioSending(dispatcher, [
      stepCompleted(0, "When ", "I order an espresso", "order", 5, "failed"),
      stepCompleted(1, "Then ", "the order can be looked up", "lookup", 0, "skipped"),
    ]);
    await load.iterate(scenario, { vu: 1, timed: true });
    stop();
    expect(measurements.figures().steps.map((step) => step.definition)).toEqual(["I order an {word}"]);
  });

  it("leaves a set-up step's HTTP calls out of the operations", async () => {
    const dispatcher = EventDispatcher.create();
    const measurements = new LoadMeasurements({ definitionOf });
    const stop = measurements.listen(dispatcher);
    const { load, scenario } = scenarioSending(dispatcher, [
      stepEvent("step.started", 0, "Given ", "espresso is in stock", "stock"),
      exchange({ method: "PATCH", operationId: "setStock", status: 200, durationMs: 2 }),
      stepCompleted(0, "Given ", "espresso is in stock", "stock", 3),
      stepEvent("step.started", 1, "When ", "I order an espresso", "order"),
      exchange({ method: "POST", operationId: "createOrder", status: 201, durationMs: 8 }),
      stepCompleted(1, "When ", "I order an espresso", "order", 9),
    ]);
    await load.iterate(scenario, { vu: 1, timed: true });
    stop();
    expect(measurements.figures().operations.map((o) => o.key)).toEqual(["createOrder"]);
  });

  it("tables each HTTP call by its operation, with what each call ended with", async () => {
    const dispatcher = EventDispatcher.create();
    const measurements = new LoadMeasurements();
    const stop = measurements.listen(dispatcher);
    const step = { id: "s1", keyword: "When", text: "I read the menu" };
    const { load, scenario } = scenarioSending(dispatcher, [
      exchange({ method: "POST", operationId: "createOrder", status: 201, durationMs: 8 }),
      exchange({ method: "GET", template: "/orders/{id}", status: 200, durationMs: 3 }),
      exchange({ method: "GET", status: 200, durationMs: 2, step }),
      exchange({ method: "GET", durationMs: 30000, step, error: { type: "TimeoutError" } }),
    ]);
    await load.iterate(scenario, { vu: 1, timed: true });
    stop();
    const operations = Object.fromEntries(measurements.figures().operations.map((o) => [o.key, o]));
    expect(Object.keys(operations)).toEqual(["createOrder", "GET /orders/{id}", "When I read the menu › GET"]);
    expect(operations["When I read the menu › GET"]?.outcomes).toEqual({ "200": 1, TimeoutError: 1 });
    expect(operations.createOrder?.latency.count).toBe(1);
  });

  it("keeps each step's wall time, and its calls' time by operation, so its time outside requests can be told", async () => {
    const dispatcher = EventDispatcher.create();
    const measurements = new LoadMeasurements({ definitionOf });
    const stop = measurements.listen(dispatcher);
    const { load, scenario } = scenarioSending(dispatcher, [
      stepEvent("step.started", 1, "When ", "I order an espresso", "order"),
      exchange({ method: "POST", operationId: "createOrder", status: 201, durationMs: 28 }),
      exchange({ method: "POST", operationId: "payOrder", status: 200, durationMs: 12 }),
      stepCompleted(1, "When ", "I order an espresso", "order", 43),
      stepEvent("step.started", 2, "Then ", "the order can be looked up", "lookup"),
      exchange({ method: "GET", template: "/orders/{id}", status: 200, durationMs: 3 }),
      exchange({ method: "GET", template: "/orders/{id}", status: 200, durationMs: 4 }),
      stepCompleted(2, "Then ", "the order can be looked up", "lookup", 9),
    ]);
    await load.iterate(scenario, { vu: 1, timed: true });
    await load.iterate(scenario, { vu: 1, timed: true });
    stop();
    const [order, lookup] = measurements.figures().steps;
    expect(order).toMatchObject({ totalMs: 86, meanMs: 43 });
    expect(order?.operations).toEqual([
      { key: "createOrder", count: 2, totalMs: 56 },
      { key: "payOrder", count: 2, totalMs: 24 },
    ]);
    expect(lookup?.operations).toEqual([{ key: "GET /orders/{id}", count: 4, totalMs: 14 }]);
  });

  it("keeps, per bucket of a step's histogram, the time of each operation and of the rest (D-216)", async () => {
    const dispatcher = EventDispatcher.create();
    const measurements = new LoadMeasurements({ definitionOf });
    const stop = measurements.listen(dispatcher);
    // Two fast iterations, where the call is most of the step, and one slow one, where the step's own code is.
    const runs = [
      { stepMs: 20, callMs: 15 },
      { stepMs: 20, callMs: 17 },
      { stepMs: 300, callMs: 20 },
    ];
    let run = 0;
    const { load, scenario } = scenarioSending(dispatcher, () => {
      const { stepMs, callMs } = runs[run++] as { stepMs: number; callMs: number };
      return [
        stepEvent("step.started", 0, "Given ", "espresso is in stock", "stock"),
        exchange({ method: "PATCH", operationId: "setStock", status: 200, durationMs: 2 }),
        stepCompleted(0, "Given ", "espresso is in stock", "stock", 3),
        stepEvent("step.started", 1, "When ", "I order an espresso", "order"),
        exchange({ method: "POST", operationId: "createOrder", status: 201, durationMs: callMs }),
        stepCompleted(1, "When ", "I order an espresso", "order", stepMs),
      ];
    });
    for (const _ of runs) {
      // eslint-disable-next-line no-await-in-loop
      await load.iterate(scenario, { vu: 1, timed: true });
    }
    stop();
    const [stock, order] = measurements.figures().steps;
    expect(stock?.bucketParts).toBeUndefined();
    expect(order?.bucketParts).toEqual({
      [String(bucketOf(20))]: { operations: { createOrder: 32 }, outsideMs: 8, stepMs: 40 },
      [String(bucketOf(300))]: { operations: { createOrder: 20 }, outsideMs: 280, stepMs: 300 },
    });
    expect(order?.latency.buckets[String(bucketOf(20))]).toBe(2);
  });

  it("counts nothing outside requests when parallel calls take longer than the step", async () => {
    const dispatcher = EventDispatcher.create();
    const measurements = new LoadMeasurements({ definitionOf });
    const stop = measurements.listen(dispatcher);
    const { load, scenario } = scenarioSending(dispatcher, [
      stepEvent("step.started", 1, "When ", "I order an espresso", "order"),
      exchange({ method: "POST", operationId: "createOrder", status: 201, durationMs: 30 }),
      exchange({ method: "POST", operationId: "payOrder", status: 200, durationMs: 30 }),
      stepCompleted(1, "When ", "I order an espresso", "order", 35),
    ]);
    await load.iterate(scenario, { vu: 1, timed: true });
    stop();
    expect(measurements.figures().steps[0]?.bucketParts).toEqual({
      [String(bucketOf(35))]: { operations: { createOrder: 30, payOrder: 30 }, outsideMs: 0, stepMs: 35 },
    });
  });

  it("drains the figures since the last drain, and starts afresh", async () => {
    const dispatcher = EventDispatcher.create();
    const measurements = new LoadMeasurements({ definitionOf });
    const stop = measurements.listen(dispatcher);
    const { load, scenario } = scenarioSending(dispatcher, [
      stepEvent("step.started", 1, "When ", "I order an espresso", "order"),
      exchange({ method: "POST", operationId: "createOrder", status: 201, durationMs: 28 }),
      stepCompleted(1, "When ", "I order an espresso", "order", 43),
    ]);
    await load.iterate(scenario, { vu: 1, timed: true });
    const first = measurements.drain();
    expect(first.steps[0]?.operations).toEqual([{ key: "createOrder", count: 1, totalMs: 28 }]);
    expect(measurements.figures()).toEqual({ scenarios: [], steps: [], operations: [], errors: {}, unattributed: 0 });
    await load.iterate(scenario, { vu: 1, timed: true });
    stop();
    expect(measurements.drain().steps[0]).toMatchObject({ totalMs: 43, operations: [{ key: "createOrder", count: 1, totalMs: 28 }] });
  });

  it("keeps a step's calls when a drain falls between the call's end and the step's", async () => {
    const dispatcher = EventDispatcher.create();
    const measurements = new LoadMeasurements({ definitionOf });
    const stop = measurements.listen(dispatcher);
    const windows: ReturnType<LoadMeasurements["drain"]>[] = [];
    const load = createLoadRuntime();
    load.runtime.suite("Feature: Ordering", () => {
      load.runtime.test("Order a drink", async () => {
        await dispatcher.dispatch(stepEvent("step.started", 1, "When ", "I order an espresso", "order"));
        await dispatcher.dispatch(exchange({ method: "POST", operationId: "createOrder", status: 201, durationMs: 28 }));
        windows.push(measurements.drain());
        await dispatcher.dispatch(stepCompleted(1, "When ", "I order an espresso", "order", 1043));
      });
    });
    await load.iterate(load.scenarios()[0] as LoadScenario, { vu: 1, timed: true });
    stop();
    windows.push(measurements.drain());
    expect(windows[0]?.steps).toEqual([]);
    expect(windows[1]?.steps[0]?.operations).toEqual([{ key: "createOrder", count: 1, totalMs: 28 }]);
    expect(windows[1]?.steps[0]?.bucketParts).toEqual({
      [String(bucketOf(1043))]: { operations: { createOrder: 28 }, outsideMs: 1015, stepMs: 1043 },
    });
  });

  it("counts an exchange recorded outside any iteration as unattributed", async () => {
    const dispatcher = EventDispatcher.create();
    const measurements = new LoadMeasurements();
    const stop = measurements.listen(dispatcher);
    await dispatcher.dispatch(exchange({ method: "GET", status: 200, durationMs: 1 }));
    stop();
    expect(measurements.figures()).toMatchObject({ unattributed: 1, operations: [] });
  });

  it("records each iteration's latency and service time, and groups failures by the step and the masked error", async () => {
    const dispatcher = EventDispatcher.create();
    const measurements = new LoadMeasurements();
    const stop = measurements.listen(dispatcher);
    const failing = (id: string) =>
      scenarioSending(
        dispatcher,
        [stepCompleted(1, "When ", "I order an espresso", "order", 5, "failed")],
        new Error(`Expected 201, got 409 for order "${id}"`)
      );
    for (const id of ["7f3c2a", "9a1e07"]) {
      const { load, scenario } = failing(id);
      // eslint-disable-next-line no-await-in-loop
      const result = await load.iterate(scenario, { vu: 1, timed: true });
      measurements.recordIteration(completed(scenario, result, { latencyMs: 40, serviceMs: 25, late: true }));
    }
    const { load, scenario } = scenarioSending(dispatcher, []);
    measurements.recordIteration(completed(scenario, await load.iterate(scenario, { vu: 2, timed: true }), { latencyMs: 10, serviceMs: 10 }));
    stop();
    const figures = measurements.figures();
    expect(figures.scenarios).toHaveLength(1);
    expect(figures.scenarios[0]).toMatchObject({ scenario: "Feature: Ordering › Order a drink", errors: 2, late: 2 });
    expect(figures.scenarios[0]?.latency).toMatchObject({ count: 3, min: 10, max: 40 });
    expect(figures.scenarios[0]?.service).toMatchObject({ count: 3, min: 10, max: 25 });
    expect(figures.errors).toEqual({
      "Feature: Ordering › Order a drink › When I order an espresso: Error: Expected #, got # for order …": 2,
    });
  });
});

describe("an error's signature", () => {
  it("keeps the class and first line, and masks what changes between iterations", () => {
    expect(errorSignature(new TypeError("fetch failed\n    at x"))).toBe("TypeError: fetch failed");
    expect(errorSignature(new Error("order 0193b2c4-7d1e-7a00-9f00-1a2b3c4d5e6f was not found"))).toBe(
      "Error: order # was not found"
    );
    expect(errorSignature("plain text 42")).toBe("Error: plain text #");
  });
});

describe("an operation's key", () => {
  it("is the operation id, else the method and template, else the step and method", () => {
    expect(operationKey({ method: "GET", operationId: "getMenu", template: "/menu" })).toBe("getMenu");
    expect(operationKey({ method: "GET", template: "/menu" })).toBe("GET /menu");
    expect(operationKey({ method: "GET", step: { keyword: "When", text: "I read the menu" } })).toBe("When I read the menu › GET");
    expect(operationKey({ method: "GET" })).toBe("GET (outside a step)");
  });
});

describe("what a load measures by period (PF54)", () => {
  const periods = { names: ["quiet", "busy", "never"], steps: new Set(["I order an {word}"]), operations: new Set(["createOrder"]) };
  const events = [
    stepEvent("step.started", 0, "When ", "I order an espresso", "order"),
    exchange({ method: "POST", operationId: "createOrder", status: 503, durationMs: 8 }),
    exchange({ method: "GET", operationId: "readOrder", status: 200, durationMs: 2 }),
    stepCompleted(0, "When ", "I order an espresso", "order", 12, "failed"),
    stepCompleted(1, "Then ", "the order can be looked up", "lookup", 4),
  ];

  it("keeps each period's scenarios, and the steps and operations named, in the order the periods are declared", async () => {
    const dispatcher = EventDispatcher.create();
    const measurements = new LoadMeasurements({ definitionOf, periods });
    const stop = measurements.listen(dispatcher);
    const { load, scenario } = scenarioSending(dispatcher, events, new Error("sold out"));
    for (const [period, latencyMs] of [["quiet", 20], ["busy", 40], ["busy", 60], [undefined, 80]] as const) {
      // eslint-disable-next-line no-await-in-loop
      const result = await load.iterate(scenario, { vu: 1, timed: true, ...(period ? { period } : {}) });
      measurements.recordIteration(completed(scenario, result, { latencyMs, serviceMs: latencyMs }));
    }
    stop();
    const figures = measurements.figures();
    expect(figures.periods?.map((each) => each.name)).toEqual(["quiet", "busy", "never"]);
    const [quiet, busy, never] = figures.periods ?? [];
    expect(quiet?.scenarios.map((each) => [each.scenario, each.latency.count, each.latency.max, each.errors])).toEqual([
      ["Feature: Ordering › Order a drink", 1, 20, 1],
    ]);
    expect(busy?.scenarios.map((each) => [each.latency.count, each.latency.sum, each.errors])).toEqual([[2, 100, 2]]);
    // Only what a threshold names: the lookup step and readOrder are not kept by period.
    expect(busy?.steps.map((each) => [each.definition, each.latency.count, each.errors])).toEqual([["I order an {word}", 2, 2]]);
    // A call that ended without a 1xx to 3xx status is an error.
    expect(busy?.operations.map((each) => [each.key, each.latency.count, each.errors])).toEqual([["createOrder", 2, 2]]);
    expect(never).toEqual({ name: "never", scenarios: [], steps: [], operations: [], dropped: 0 });
    // The load's own figures hold every iteration, in a period or not.
    expect(figures.scenarios[0]?.latency.count).toBe(4);
  });

  it("starts each period afresh after a drain, as a worker's window does", async () => {
    const dispatcher = EventDispatcher.create();
    const measurements = new LoadMeasurements({ definitionOf, periods });
    const stop = measurements.listen(dispatcher);
    const { load, scenario } = scenarioSending(dispatcher, events);
    const result = await load.iterate(scenario, { vu: 1, timed: true, period: "busy" });
    measurements.recordIteration(completed(scenario, result, { latencyMs: 30, serviceMs: 30 }));
    measurements.recordDrop("busy");
    stop();
    expect(measurements.drain().periods?.[1]).toMatchObject({ name: "busy", dropped: 1 });
    expect(measurements.figures().periods?.[1]).toEqual({ name: "busy", scenarios: [], steps: [], operations: [], dropped: 0 });
  });
});
