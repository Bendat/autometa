import { describe, expect, it, vi } from "vitest";

import { createLoadRuntime, type LoadScenario } from "./load-runtime";

// Which iterations ran with their assertions unrecorded: the real function, watched.
// What it awaits is inside too, so the mark is an async context of its own.
const quiet = await vi.hoisted(async () => {
  const { AsyncLocalStorage } = await import("node:async_hooks");
  return { calls: 0, inside: new AsyncLocalStorage<true>() };
});
vi.mock("@autometa/assertions/internal", async (actual) => {
  const real = await actual<typeof import("@autometa/assertions/internal")>();
  return {
    ...real,
    unrecorded: <R>(run: () => R): R => {
      quiet.calls += 1;
      return real.unrecorded(() => quiet.inside.run(true, run));
    },
  };
});

describe("the load runtime's assertion records", () => {
  it("are kept for the smoke pass and left out of warm-up and timed iterations", async () => {
    const load = createLoadRuntime();
    const seen: boolean[] = [];
    load.runtime.suite("Feature: Ordering", () => {
      load.runtime.test("Order a drink", () => {
        seen.push(quiet.inside.getStore() === true);
      });
    });
    const [scenario] = [...load.scenarios()] as [LoadScenario];
    await load.iterate(scenario, { vu: 0, timed: false });
    await load.iterate(scenario, { vu: 1, timed: false });
    await load.iterate(scenario, { vu: 1, timed: true });
    await load.iterate(scenario, { vu: 2, timed: true, group: "browsers" });
    expect(seen).toEqual([false, true, true, true]);
    expect(quiet.calls).toBe(3);
  });

  it('are kept in every iteration when the load records "all"', async () => {
    quiet.calls = 0;
    const load = createLoadRuntime({ assertionRecords: "all" });
    const seen: boolean[] = [];
    load.runtime.suite("Feature: Ordering", () => {
      load.runtime.test("Order a drink", () => {
        seen.push(quiet.inside.getStore() === true);
      });
    });
    const [scenario] = [...load.scenarios()] as [LoadScenario];
    await load.iterate(scenario, { vu: 0, timed: false });
    await load.iterate(scenario, { vu: 1, timed: false });
    await load.iterate(scenario, { vu: 1, timed: true });
    await load.iterate(scenario, { vu: 2, timed: true, group: "browsers" });
    expect(seen).toEqual([false, false, false, false]);
    expect(quiet.calls).toBe(0);
  });
});
