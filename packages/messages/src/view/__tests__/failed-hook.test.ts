import { describe, expect, it } from "vitest";

import { Script, failure, picklesOf } from "../../__tests__/script.js";
import { reduce } from "./capture.js";

const ORDERS = `Feature: Orders

  Scenario: An order is taken
    Given an order is placed
`;

/** What `@autometa/suite-tree` leaves on the error of a `BeforeRun` or `BeforeAll` hook. */
const markedBy = <E extends object>(error: E, hook: { kind: string; label?: string; name?: string; source?: string }): E =>
  Object.defineProperty(error, Symbol.for("@autometa/suite-tree/failed-hook"), { value: hook });

const reduceFailure = async (error: unknown, options: Parameters<typeof reduce>[1] = {}) => {
  const pickle = picklesOf("features/orders.feature", ORDERS)[0];
  if (!pickle) {
    throw new Error("no pickle");
  }
  const script = new Script(pickle);
  script.scenarioStarted().scenarioCompleted({ status: "failed", error, outcome: { status: "failed", attempts: 1 } });
  const [view] = await reduce(script.events, options);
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

  it("is named by its kind when it has no name", async () => {
    const attempt = await reduceFailure(markedBy(failure("no"), { kind: "BeforeRun", source: "suite.ts:7" }));

    expect(attempt?.items[0]?.text).toBe("BeforeRun hook");
  });

  it("hands a failed BeforeRun to a caller that reports it itself, and the scenario says what the caller answers", async () => {
    const label = 'BeforeRun "open the till" of "root"';
    const error = markedBy(failure("the till would not open"), { kind: "BeforeRun", label, name: "open the till" });
    const reported: [string | undefined, string][] = [];

    const attempt = await reduceFailure(error, {
      reportBeforeRun: (hook, thrown) => {
        reported.push([hook.label, thrown.message]);
        return { name: "Error", message: "did not run", frames: [] };
      },
    });

    expect(reported).toEqual([[label, "the till would not open"]]);
    expect(attempt?.items.map((item) => [item.kind, item.status])).toEqual([["step", "skipped"]]);
    expect(attempt?.error?.message).toBe("did not run");
  });

  it("keeps a failed BeforeAll as an item of the scenario, whatever reports a BeforeRun", async () => {
    const error = markedBy(failure("the till would not open"), { kind: "BeforeAll", label: 'BeforeAll of "root"' });
    const reported: unknown[] = [];

    const attempt = await reduceFailure(error, {
      reportBeforeRun: (hook, thrown) => {
        reported.push(hook);
        return thrown;
      },
    });

    expect(reported).toEqual([]);
    expect(attempt?.items[0]?.text).toBe("BeforeAll hook");
  });

  it("adds no item for an error no run hook threw", async () => {
    const attempt = await reduceFailure(failure("the world would not build"));

    expect(attempt?.items).toEqual([]);
    expect(attempt?.error?.message).toBe("the world would not build");
  });
});
