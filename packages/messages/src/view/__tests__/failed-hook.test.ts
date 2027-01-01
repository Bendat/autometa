import { describe, expect, it } from "vitest";

import { Script, failure, picklesOf } from "../../__tests__/script.js";
import { reduce } from "./capture.js";

const ORDERS = `Feature: Orders

  Scenario: An order is taken
    Given an order is placed
`;

/** What `@autometa/suite-tree` leaves on the error of a `BeforeRun` or `BeforeAll` hook. */
const markedBy = <E extends object>(error: E, hook: { kind: string; name?: string; source?: string }): E =>
  Object.defineProperty(error, Symbol.for("@autometa/suite-tree/failed-hook"), { value: hook });

const reduceFailure = async (error: unknown) => {
  const pickle = picklesOf("features/orders.feature", ORDERS)[0];
  if (!pickle) {
    throw new Error("no pickle");
  }
  const script = new Script(pickle);
  script.scenarioStarted().scenarioCompleted({ status: "failed", error, outcome: { status: "failed", attempts: 1 } });
  const [view] = await reduce(script.events);
  return view?.attempts[0];
};

describe("createScenarioViews: a run hook that failed", () => {
  it("is an item of the scenario it was setting up, under its name, ahead of the steps that never ran", async () => {
    const error = markedBy(failure("the till would not open"), { kind: "BeforeAll", name: "open the till", source: "suite.ts:7" });

    const attempt = await reduceFailure(error);

    expect(attempt?.items.map((item) => [item.kind, item.text, item.status, item.location])).toEqual([
      ["hook", "BeforeAll: open the till", "failed", { file: "suite.ts", line: 7 }],
      ["step", "an order is placed", "skipped", expect.anything()],
    ]);
    expect(attempt?.items[0]?.error?.message).toBe("the till would not open");
    expect(attempt?.error).toBeUndefined();
  });

  it("says its kind as the events name it", async () => {
    const beforeAll = await reduceFailure(markedBy(failure("no"), { kind: "BeforeAll", name: "open the till" }));
    const beforeRun = await reduceFailure(markedBy(failure("no"), { kind: "BeforeRun" }));

    expect(beforeAll?.items[0]?.hook).toBe("beforeAll");
    expect(beforeRun?.items[0]?.hook).toBe("beforeRun");
  });

  it("says no kind when the mark names one the events do not know", async () => {
    const attempt = await reduceFailure(markedBy(failure("no"), { kind: "Warmup" }));

    expect(attempt?.items[0]?.text).toBe("Warmup hook");
    expect(attempt?.items[0]).not.toHaveProperty("hook");
  });

  it("is named by its kind when it has no name", async () => {
    const attempt = await reduceFailure(markedBy(failure("no"), { kind: "BeforeRun", source: "suite.ts:7" }));

    expect(attempt?.items[0]?.text).toBe("BeforeRun hook");
  });

  it("adds no item for an error no run hook threw", async () => {
    const attempt = await reduceFailure(failure("the world would not build"));

    expect(attempt?.items).toEqual([]);
    expect(attempt?.error?.message).toBe("the world would not build");
  });
});
