// The order steps are listed in, over several scenarios: each scenario's together, in the order first seen, then by
// their place in it.
import { EventDispatcher, type TestEvent } from "@autometa/events";
import { describe, expect, it } from "vitest";

import { LatencyHistogram } from "./histogram";
import { createLoadRuntime, type LoadScenario } from "./load-runtime";
import { LoadMeasurements, type LoadFigures, type StepFigures } from "./measurements";
import { EMPTY_FIGURES, mergeFigures } from "./merge";
import { summaryLines } from "./summary";

const histogram = () => {
  const each = new LatencyHistogram();
  each.record(5);
  return each.toJSON();
};

const step = (scenario: string, index: number, uri?: string): StepFigures => ({
  scenario,
  ...(uri ? { uri } : {}),
  index,
  keyword: "When",
  text: `step ${index}`,
  setUp: false,
  latency: histogram(),
  totalMs: 5,
  meanMs: 5,
  operations: [],
  errors: 0,
});

const named = (steps: readonly StepFigures[]) => steps.map((each) => `${each.scenario}#${each.index}`);

describe("the order of steps", () => {
  it("merges each scenario's steps together, by their place, the scenarios as first seen", () => {
    const merged = [[step("A", 1)], [step("B", 0), step("A", 0)]]
      .map((steps): LoadFigures => ({ ...EMPTY_FIGURES, steps }))
      .reduce(mergeFigures, EMPTY_FIGURES);
    expect(named(merged.steps)).toEqual(["A#0", "A#1", "B#0"]);
  });

  it("measures them in that order when scenarios' steps complete interleaved", async () => {
    const dispatcher = EventDispatcher.create();
    const measurements = new LoadMeasurements();
    const stop = measurements.listen(dispatcher);
    const completed = (index: number) =>
      ({
        type: "step.completed",
        step: { id: `s${index}`, keyword: "When ", text: `step ${index}` },
        metadata: { index, status: "passed", durationMs: 1 },
      }) as unknown as TestEvent;
    let next = 0;
    const load = createLoadRuntime();
    load.runtime.suite("Feature: Ordering", () => {
      for (const name of ["A", "B"]) {
        load.runtime.test(name, async () => {
          const index = [1, 0, 0][next++] as number;
          await dispatcher.dispatch(completed(index));
        });
      }
    });
    const [a, b] = load.scenarios() as [LoadScenario, LoadScenario];
    for (const scenario of [a, b, a]) {
      // eslint-disable-next-line no-await-in-loop
      await load.iterate(scenario, { vu: 1, timed: true });
    }
    stop();
    const [first, second] = [a.fullName, b.fullName];
    expect(named(measurements.figures().steps)).toEqual([`${first}#0`, `${first}#1`, `${second}#0`]);
  });

  it("heads each scenario apart in the summary when two features name one alike", () => {
    const lines = summaryLines({
      kind: "ran",
      iterations: 2,
      wallMs: 1000,
      seed: 1,
      stopped: false,
      groups: [],
      figures: { ...EMPTY_FIGURES, steps: [step("Order a tea", 0, "features/cafe.feature"), step("Order a tea", 0, "features/terrace.feature")] },
    });
    expect(lines.filter((line) => line === "  Order a tea")).toHaveLength(2);
  });
});
