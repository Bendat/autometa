import { describe, expect, it } from "vitest";

import type { LoadScenario } from "./load-runtime";
import { AM3604, selectLoad } from "./selection";

const scenario = (name: string, tags: readonly string[], outlineId?: string): LoadScenario => ({
  name,
  path: ["Ordering"],
  suites: [{ title: "Ordering" }],
  fullName: `Ordering › ${name}`,
  tags,
  ...(outlineId !== undefined ? { outlineId } : {}),
  body: () => undefined,
});

const weights = (scenarios: readonly LoadScenario[]) =>
  selectLoad(scenarios).map(({ scenario: selected, weight }) => [selected.name, weight]);

describe("which scenarios a load runs", () => {
  it("takes a scenario tagged @perf or with any @perf: tag, its feature's included, and leaves the rest", () => {
    expect(
      weights([
        scenario("Order a drink", ["@perf:weight=3"]),
        scenario("Read the menu", ["@perf", "@smoke"]),
        scenario("Pay by card", ["@smoke"]),
        scenario("A tag that only looks like it", ["@performance"]),
      ])
    ).toEqual([
      ["Order a drink", 3],
      ["Read the menu", 1],
    ]);
  });

  it("shares an outline's weight between its rows", () => {
    expect(
      weights([
        scenario("Order a drink (espresso)", ["@perf:weight=4"], "outline-1"),
        scenario("Order a drink (latte)", ["@perf:weight=4"], "outline-1"),
        scenario("Read the menu", ["@perf"]),
      ])
    ).toEqual([
      ["Order a drink (espresso)", 2],
      ["Order a drink (latte)", 2],
      ["Read the menu", 1],
    ]);
  });

  it("refuses a weight that is not a positive number, naming the scenario", () => {
    for (const tag of ["@perf:weight=0", "@perf:weight=many", "@perf:weight="]) {
      let thrown: unknown;
      try {
        selectLoad([scenario("Order a drink", [tag])]);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toMatchObject({
        code: AM3604,
        exitCode: 2,
        message: expect.stringContaining(`"Ordering › Order a drink" has ${tag}`) as unknown,
      });
    }
  });
});
