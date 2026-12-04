import { describe, expect, it } from "vitest";

import { ScopeComposer } from "../scope-composer";
import { orderByRankThenRegistration } from "../step-order";

describe("orderByRankThenRegistration", () => {
  it("keeps registration order for equal ranks, including past step-9", () => {
    let next = 0;
    // Deterministic "step-<n>" ids, as the default id generator produces.
    const composer = new ScopeComposer({ idFactory: () => `step-${(next += 1)}` });
    const registered = Array.from({ length: 12 }, (_, i) =>
      composer.registerStep("Given", `step number ${i + 1}`, () => undefined)
    );
    const input = Array.from(composer.plan.stepsById.values());
    // The ids are what a string comparison would get wrong: "step-10" < "step-9".
    expect(registered.map((s) => s.id)).toContain("step-10");
    expect("step-10".localeCompare("step-9")).toBeLessThan(0);
    const ninth = registered[8];
    const tenth = registered[9];

    const ordered = orderByRankThenRegistration(input, () => 0);

    expect(ordered.map((s) => s.expression)).toEqual(registered.map((s) => s.expression));
    expect(ordered.findIndex((s) => s.id === ninth?.id)).toBeLessThan(
      ordered.findIndex((s) => s.id === tenth?.id)
    );
  });

  it("puts higher ranks first and keeps order within each rank", () => {
    const items = [
      { name: "a", rank: 0 },
      { name: "b", rank: 100 },
      { name: "c", rank: 0 },
      { name: "d", rank: 100 },
    ];
    expect(orderByRankThenRegistration(items, (i) => i.rank).map((i) => i.name)).toEqual([
      "b",
      "d",
      "a",
      "c",
    ]);
  });

  it("does not mutate its input", () => {
    const items = [{ rank: 0 }, { rank: 1 }];
    orderByRankThenRegistration(items, (i) => i.rank);
    expect(items.map((i) => i.rank)).toEqual([0, 1]);
  });
});
