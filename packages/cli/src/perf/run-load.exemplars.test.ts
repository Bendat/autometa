// The iterations a load hands on for its exemplars (design performance-mode PF22): their place on the load's clock, the
// error group each failure is counted under, and nothing of the smoke pass or the warm-up.
import { EventDispatcher, type TestEvent } from "@autometa/events";
import { installConsoleCapture, isConsoleCaptured, releaseConsoleCapture } from "@autometa/executor/internal";
import { afterEach, describe, expect, it } from "vitest";

import { ExemplarRecorder } from "./exemplar-recorder";
import { createLoadRuntime, currentIteration } from "./load-runtime";
import { runLoad } from "./run-load";
import { TIMER_SLACK_MS } from "./__tests__/timing";

const pickle = {
  id: "p1",
  name: "Order a coffee",
  uri: "features/cafe.feature",
  tags: [],
  steps: [],
  feature: { keyword: "Feature", name: "Café", tags: [] },
  scenario: { keyword: "Scenario", name: "Order a coffee", type: "scenario" },
};

/** A scenario that sends its start and end, and every third time throws. */
const loadWith = (dispatcher: EventDispatcher) => {
  const load = createLoadRuntime();
  let calls = 0;
  load.runtime.suite("Café", () => {
    load.runtime.test("Order a coffee", async () => {
      calls += 1;
      const status = calls % 3 === 0 ? "failed" : "passed";
      await dispatcher.dispatch({ type: "scenario.started", pickle } as unknown as TestEvent);
      await new Promise((resolve) => setTimeout(resolve, 2));
      await dispatcher.dispatch({
        type: "scenario.completed",
        pickle,
        metadata: { status, outcome: { status, attempts: 1 } },
      } as unknown as TestEvent);
      if (status === "failed") throw new Error("the till is closed");
    });
  });
  return load;
};

describe("a load's exemplar candidates", () => {
  it("are of the measured iterations only, on the load's clock, each failure with the group the figures count", async () => {
    const dispatcher = EventDispatcher.create();
    const load = loadWith(dispatcher);
    const exemplars = new ExemplarRecorder({ views: { root: "/cafe" }, worker: 1 });
    // The smoke pass is the first call, and passes; the warm-up's come next.
    // The load's clock starts inside the call, so no iteration on it can end later than the call took.
    const began = performance.now();
    const outcome = await runLoad({
      load,
      model: { kind: "closed", vus: 2, iterations: 12 },
      warmUpMs: 6,
      dispatcher,
      exemplars,
    });
    const tookMs = performance.now() - began;
    if (outcome.kind !== "ran") throw new Error("the load did not run");
    const kept = outcome.exemplars ?? [];
    expect(kept.length).toBeGreaterThanOrEqual(4);
    expect(exemplars.buffered).toBe(0);
    const failures = kept.filter(({ exemplar }) => exemplar.outcome === "failed");
    expect(failures.length).toBeGreaterThanOrEqual(3);
    expect(Object.keys(outcome.figures.errors)).toEqual([failures[0]?.exemplar.errorGroup]);
    for (const { id, exemplar } of kept) {
      expect(id).toBe("Café › Order a coffee");
      expect(exemplar.group).toBe("default");
      // After the warm-up's time, and no later than the load has run.
      expect(exemplar.intendedMs).toBeGreaterThanOrEqual(6 - TIMER_SLACK_MS);
      expect(exemplar.startMs).toBeGreaterThanOrEqual(exemplar.intendedMs - 0.2);
      expect(exemplar.startMs + exemplar.serviceMs).toBeLessThanOrEqual(tookMs);
      expect(exemplar.view.attempts[0]?.status).toBe(exemplar.outcome);
    }
  });
});

describe("a load's console", () => {
  afterEach(() => releaseConsoleCapture());

  /** Whether the console was captured in each iteration, by the virtual user running it: `0` is the smoke pass. */
  const capturedBy = async (): Promise<Array<readonly [vu: number | undefined, captured: boolean]>> => {
    const seen: Array<readonly [number | undefined, boolean]> = [];
    const load = createLoadRuntime();
    load.runtime.suite("Café", () => {
      load.runtime.test("Order a coffee", async () => {
        seen.push([currentIteration()?.vu, isConsoleCaptured()]);
        await new Promise((resolve) => setTimeout(resolve, 2));
      });
    });
    await runLoad({ load, model: { kind: "closed", vus: 1, iterations: 3 }, warmUpMs: 5 });
    return seen;
  };

  it("is left to the terminal in the smoke pass, and captured in the warm-up and the load (PF23)", async () => {
    // As the executor does at registration, for a runtime that owns the console.
    installConsoleCapture();
    const [smoke, ...measured] = await capturedBy();
    expect(smoke).toEqual([0, false]);
    expect(measured.length).toBeGreaterThan(3);
    expect(new Set(measured.map(([, captured]) => captured))).toEqual(new Set([true]));
  });

  it("is never captured when the run left it alone", async () => {
    expect(new Set((await capturedBy()).map(([, captured]) => captured))).toEqual(new Set([false]));
  });
});
