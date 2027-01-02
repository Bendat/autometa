import { currentVirtualUser } from "@autometa/suite-tree/internal";
import { describe, expect, it } from "vitest";

import { createLoadRuntime, currentIteration, loadScenarioId, type LoadScenario } from "./load-runtime";

/** The registered scenarios, which the test knows are there. */
const registered = (list: readonly LoadScenario[]): LoadScenario[] => [...list];

const tick = (ms = 1): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe("the load runtime", () => {
  it("records the scenarios the executor registers, in order, under their suites", () => {
    const load = createLoadRuntime();
    const { suite, test } = load.runtime;
    suite("Feature: Ordering", () => {
      test("Order a drink", () => undefined);
      suite("Rule: Takeaway", () => {
        test("Order to take away", () => undefined);
      });
    });
    suite("Feature: Menu", () => {
      test("Read the menu", () => undefined);
    });
    expect(load.scenarios().map((s) => ({ name: s.name, path: s.path }))).toEqual([
      { name: "Order a drink", path: ["Feature: Ordering"] },
      { name: "Order to take away", path: ["Feature: Ordering", "Rule: Takeaway"] },
      { name: "Read the menu", path: ["Feature: Menu"] },
    ]);
  });

  it("sets up and tears down only the suites above the scenarios it keeps, with the root's own hooks", async () => {
    const load = createLoadRuntime();
    const { suite, test, beforeAll, afterAll } = load.runtime;
    const ran: string[] = [];
    beforeAll(() => void ran.push("set up the run"));
    afterAll(() => void ran.push("tear down the run"));
    suite("Feature: Ordering", () => {
      beforeAll(() => void ran.push("open the till"));
      afterAll(() => void ran.push("close the till"));
      suite("Rule: Takeaway", () => {
        beforeAll(() => void ran.push("stack the cups"));
        test("Order to take away", () => undefined);
      });
      suite("Rule: Seated", () => {
        beforeAll(() => void ran.push("lay the tables"));
        test("Order at a table", () => undefined);
      });
    });
    suite("Feature: Menu", () => {
      beforeAll(() => void ran.push("print the menu"));
      afterAll(() => void ran.push("file the menu"));
      test("Read the menu", () => undefined);
    });
    load.keep(load.scenarios().filter((scenario) => scenario.name === "Order to take away"));
    await load.setUp();
    await load.tearDown();
    expect(ran).toEqual(["set up the run", "open the till", "stack the cups", "close the till", "tear down the run"]);
  });

  it("leaves out what the executor will not run: skipped, todo and pending scenarios, and skipped suites", () => {
    const load = createLoadRuntime();
    const { suite, test } = load.runtime;
    suite("Feature: Ordering", () => {
      test("Runs", () => undefined);
      test.skip("Left out by the tag filter", () => undefined);
      test.todo?.("Not written");
      test.pending?.("Pending");
      test.skipWithReason?.("No steps", "no-steps");
    });
    suite.skip("Feature: Skipped", () => {
      test("Never registered", () => undefined);
    });
    expect(load.scenarios().map((s) => s.name)).toEqual(["Runs"]);
  });

  it("keeps the metadata the executor hands a suite", () => {
    const load = createLoadRuntime();
    const withMetadata = (load.runtime.suite as unknown as {
      __withMetadata: (metadata: unknown, register: () => void) => void;
    }).__withMetadata;
    withMetadata({ kind: "feature", keyword: "Feature" }, () => {
      load.runtime.suite("Ordering", () => load.runtime.test("Order a drink", () => undefined));
    });
    expect(load.scenarios()[0]?.suites[0]).toEqual({ title: "Ordering", metadata: { kind: "feature", keyword: "Feature" } });
  });

  it("takes a scenario's file from its feature's suite metadata, and tells two features of one name apart", () => {
    const load = createLoadRuntime();
    const withMetadata = (load.runtime.suite as unknown as {
      __withMetadata: (metadata: unknown, register: () => void) => void;
    }).__withMetadata;
    for (const uri of ["features/ordering.feature", "features/terrace/ordering.feature"]) {
      withMetadata({ kind: "feature", keyword: "Feature", uri }, () => {
        load.runtime.suite("Ordering", () => load.runtime.test("Order a drink", () => undefined));
      });
    }
    load.runtime.suite("No file", () => load.runtime.test("Order a drink", () => undefined));
    const scenarios = load.scenarios();
    expect(scenarios.map((scenario) => scenario.uri)).toEqual([
      "features/ordering.feature",
      "features/terrace/ordering.feature",
      undefined,
    ]);
    expect(scenarios.map(loadScenarioId)).toEqual([
      "features/ordering.feature#Ordering › Order a drink",
      "features/terrace/ordering.feature#Ordering › Order a drink",
      "No file › Order a drink",
    ]);
  });

  it("sets up outer suites first and tears down inner suites first, then the worker's hooks once", async () => {
    const load = createLoadRuntime();
    const { suite, test, beforeAll, afterAll } = load.runtime;
    const calls: string[] = [];
    const endOfWorker = () => void calls.push("afterWorker");
    beforeAll(() => void calls.push("root before"));
    afterAll(() => void calls.push("root after"));
    suite("A", () => {
      beforeAll(() => void calls.push("A before"));
      afterAll(() => void calls.push("A after"));
      load.runtime.afterWorker?.(endOfWorker);
      suite("A.1", () => {
        beforeAll(() => void calls.push("A.1 before"));
        afterAll(() => void calls.push("A.1 after"));
        test("t", () => undefined);
      });
    });
    suite("B", () => {
      load.runtime.afterWorker?.(endOfWorker);
      beforeAll(() => void calls.push("B before"));
      afterAll(() => void calls.push("B after"));
      test("u", () => undefined);
    });
    await load.setUp();
    await load.tearDown();
    expect(calls).toEqual([
      "root before",
      "A before",
      "A.1 before",
      "B before",
      "B after",
      "A.1 after",
      "A after",
      "root after",
      "afterWorker",
    ]);
  });

  it("runs an iteration in a context of its own, which the executor's calls read even when iterations interleave", async () => {
    const load = createLoadRuntime();
    load.runtime.suite("Feature", () => {
      load.runtime.test("Order a drink", async () => {
        const name = load.runtime.currentTestName();
        await tick(5);
        load.runtime.reportOutcome?.({ status: "passed", attempts: 1 } as never);
        expect(load.runtime.currentTestName()).toBe(name);
      });
    });
    const [scenario] = registered(load.scenarios()) as [LoadScenario];
    const seen: Array<number | undefined> = [];
    const results = await Promise.all(
      [1, 2, 3].map((vu) =>
        load.iterate(scenario, { vu, timed: true }, () => {
          seen.push(currentIteration()?.vu);
        })
      )
    );
    expect(results.map((r) => r.outcome)).toEqual(["passed", "passed", "passed"]);
    expect(results.every((r) => r.error === undefined)).toBe(true);
    expect(seen.sort()).toEqual([1, 2, 3]);
    expect(currentIteration()).toBeUndefined();
    expect(load.runtime.currentTestName()).toBeUndefined();
  });

  it("runs an iteration as its virtual user: its number in its group, and the smoke pass's own", async () => {
    const load = createLoadRuntime();
    const users: (string | undefined)[] = [];
    load.runtime.suite("Feature: Ordering", () => {
      load.runtime.test("Order a drink", async () => {
        await tick();
        users.push(currentVirtualUser());
      });
    });
    const [scenario] = registered(load.scenarios()) as [LoadScenario];
    await load.iterate(scenario, { vu: 0, timed: false });
    await load.iterate(scenario, { vu: 1, timed: false });
    await load.iterate(scenario, { vu: 1, timed: true });
    await load.iterate(scenario, { vu: 1, timed: true, group: "browsers" });
    await load.iterate(scenario, { vu: 2, timed: true, group: "browsers" });
    expect(users).toEqual(["smoke", "default/1", "default/1", "browsers/1", "browsers/2"]);
    expect(currentVirtualUser()).toBeUndefined();
  });

  it("returns what an iteration threw instead of throwing it, so the load goes on", async () => {
    const load = createLoadRuntime();
    load.runtime.suite("Feature", () => {
      load.runtime.test("Fails", () => {
        throw new Error("409 for order 7f3c");
      });
      load.runtime.test("Skips itself", () => {
        load.runtime.skipCurrentTest?.("requires a till");
      });
    });
    const [fails, skips] = registered(load.scenarios()) as [LoadScenario, LoadScenario];
    const failed = await load.iterate(fails, { vu: 1, timed: true });
    expect(failed.error).toBeInstanceOf(Error);
    expect((failed.error as Error).message).toBe("409 for order 7f3c");
    const skipped = await load.iterate(skips, { vu: 1, timed: true });
    expect(skipped).toMatchObject({ outcome: "skipped", reason: "requires a till" });
  });

  it("keeps the features that failed to load, so the run can refuse to start", () => {
    const load = createLoadRuntime();
    load.runtime.loadFailure?.("src/features/broken.feature", new Error("AM2108"));
    expect(load.loadFailures()).toEqual([{ title: "src/features/broken.feature", error: new Error("AM2108") }]);
    expect(load.scenarios()).toEqual([]);
  });
});
