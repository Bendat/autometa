import { describe, expect, it } from "vitest";

import { createPicker } from "./driver";
import {
  AM3610,
  assignGroups,
  groupHeaderLines,
  groupLimitsLine,
  groupSeed,
  resolveLoadGroups,
  type LoadGroup,
} from "./groups";
import type { LoadScenario } from "./load-runtime";
import { AM3602 } from "./model";
import type { WeightedScenario } from "./selection";

const refusalOf = (run: () => unknown): { code?: string; exitCode?: number; message: string } => {
  try {
    run();
  } catch (error) {
    return error as { code?: string; exitCode?: number; message: string };
  }
  throw new Error("nothing was refused");
};

const feed = {
  select: "@feed",
  startAt: "1m",
  warmUp: "15s",
  model: { kind: "open" as const, rate: 200, duration: "5m", maxVus: 50 },
};
const search = { select: "@search", model: { kind: "closed" as const, vus: 20, duration: "6m" } };

const scenario = (name: string, ...tags: string[]): WeightedScenario => ({
  scenario: { name, fullName: name, path: [], suites: [], tags, body: () => undefined } satisfies LoadScenario,
  weight: 1,
});

describe("a load's groups (PF45)", () => {
  it("resolves each group's model, start and warm-up, a group's own warm-up over perf.warmUp", () => {
    const { groups } = resolveLoadGroups({ groups: { feed, search }, warmUp: "5s" });
    expect(groups).toEqual([
      {
        name: "feed",
        select: "@feed",
        model: { kind: "open", stages: [{ durationMs: 300_000, from: 200, to: 200 }], maxVus: 50 },
        startAtMs: 60_000,
        warmUpMs: 15_000,
      },
      { name: "search", select: "@search", model: { kind: "closed", vus: 20, durationMs: 360_000 }, startAtMs: 0, warmUpMs: 5_000 },
    ]);
  });

  it("reads only the model flags of the command's options", () => {
    const options = { cwd: "/project", workers: 2, seed: 4 };
    expect(resolveLoadGroups({ groups: { search } }, options).groups).toHaveLength(1);
  });

  it("refuses the command line's model flags, which would not say which group they mean", () => {
    for (const override of [{ vus: 2 }, { rate: 5 }, { duration: "1m" }, { iterations: 3 }]) {
      expect(refusalOf(() => resolveLoadGroups({ groups: { search } }, override)).message).toContain("perf.groups");
    }
  });
});

describe("ceilings over the groups together (PF48)", () => {
  it("adds the groups' users and rates over time, and names the moment of the peak", () => {
    const resolved = resolveLoadGroups({ groups: { feed, search } });
    expect(resolved.peak).toEqual({ vus: 70, vusAtMs: 60_000, rate: 200 });
    // The feed starts at 1:00, warms for 15 s and runs 5 m.
    expect(resolved.endMs).toBe(375_000);
    expect(groupLimitsLine(resolved)).toBe("Limits: 70 of 100 users at the peak (1:00), 200 of 200 a second, 6m 15s of 15m");
  });

  it("refuses users above the limit at the moment they are asked for together, naming the groups", () => {
    const refusal = refusalOf(() => resolveLoadGroups({ groups: { feed, search }, limits: { vus: 60 } }));
    expect(refusal).toMatchObject({ code: AM3602, exitCode: 2 });
    expect(refusal.message).toContain("70 virtual users at 1:00 (the feed and search groups), above its limit of 60");
  });

  it("allows groups that never run at the same time to each use the whole limit", () => {
    const early = { select: "@a", model: { kind: "closed" as const, vus: 80, duration: "1m" } };
    const late = { select: "@b", startAt: "1m", model: { kind: "closed" as const, vus: 80, duration: "1m" } };
    expect(resolveLoadGroups({ groups: { early, late } }).peak).toEqual({ vus: 80, vusAtMs: 0, rate: 0 });
  });

  it("adds a ramp to what runs beside it, and names where the sum is highest", () => {
    const ramp = {
      select: "@a",
      model: { kind: "open" as const, maxVus: 5, stages: [{ duration: "10s", target: 150 }, { duration: "10s", target: 0 }] },
    };
    const steady = { select: "@b", startAt: "5s", model: { kind: "open" as const, rate: 60, duration: "1m", maxVus: 5 } };
    const refusal = refusalOf(() => resolveLoadGroups({ groups: { ramp, steady } }));
    expect(refusal.message).toContain("210 arrivals a second at 0:10 (the ramp and steady groups), above its limit of 200");
  });

  it("counts a warm-up's rate from the group's start", () => {
    const one = { select: "@a", warmUp: "10s", model: { kind: "open" as const, rate: 150, duration: "1s", maxVus: 5 } };
    const two = { select: "@b", model: { kind: "open" as const, rate: 100, duration: "5s", maxVus: 5 } };
    expect(refusalOf(() => resolveLoadGroups({ groups: { one, two } })).message).toContain("250 arrivals a second at 0:00");
  });

  it("refuses a load whose last group ends past the longest a load may be", () => {
    const late = { select: "@a", startAt: "14m", warmUp: "30s", model: { kind: "closed" as const, vus: 1, duration: "1m" } };
    expect(refusalOf(() => resolveLoadGroups({ groups: { search, late } })).message).toContain(
      "15m 30s until its last group, late, ends, above its limit of 15m"
    );
  });
});

describe("which scenarios a group holds (PF46)", () => {
  const groups = resolveLoadGroups({ groups: { feed, search } }).groups;

  it("takes what each expression selects of the load's scenarios, with their weights", () => {
    const mix = [scenario("Place an order", "@perf", "@feed"), scenario("Search the menu", "@perf", "@search"), scenario("Read the menu", "@perf", "@search")];
    mix[2] = { ...(mix[2] as WeightedScenario), weight: 3 };
    expect(assignGroups(groups, mix).map((group) => [group.name, group.mix.map((each) => [each.scenario.name, each.weight])])).toEqual([
      ["feed", [["Place an order", 1]]],
      [
        "search",
        [
          ["Search the menu", 1],
          ["Read the menu", 3],
        ],
      ],
    ]);
  });

  it("refuses a scenario two groups select, naming both (AM3610)", () => {
    const mix = [scenario("Place an order", "@perf", "@feed", "@search"), scenario("Read the menu", "@perf", "@search")];
    const refusal = refusalOf(() => assignGroups(groups, mix));
    expect(refusal).toMatchObject({ code: AM3610, exitCode: 2 });
    expect(refusal.message).toContain('"Place an order" is selected by two groups, "feed" and "search"');
  });

  it("refuses a scenario of the load no group selects (AM3610)", () => {
    const mix = [scenario("Place an order", "@perf", "@feed"), scenario("Read the menu", "@perf"), scenario("Search", "@perf", "@search")];
    const refusal = refusalOf(() => assignGroups(groups, mix));
    expect(refusal).toMatchObject({ code: AM3610, exitCode: 2 });
    expect(refusal.message).toContain('No group selects "Read the menu"');
  });

  it("refuses a group with no scenario to run (AM3610)", () => {
    const refusal = refusalOf(() => assignGroups(groups, [scenario("Search", "@perf", "@search")]));
    expect(refusal).toMatchObject({ code: AM3610, exitCode: 2 });
    expect(refusal.message).toContain('The "feed" group selects no scenario of the load (select: "@feed")');
  });
});

describe("the header's lines (PF51)", () => {
  const groups = (input: Parameters<typeof resolveLoadGroups>[0]) =>
    resolveLoadGroups(input).groups.map((group): LoadGroup & { mix: WeightedScenario[] } => ({ ...group, mix: [scenario("one")] }));

  it("says each group's model, its start, where measuring begins after a warm-up, its length and its scenarios", () => {
    const resolved = groups({ groups: { feed, search } });
    resolved[1] = { ...(resolved[1] as (typeof resolved)[number]), mix: [scenario("a"), scenario("b")] };
    expect(groupHeaderLines(resolved)).toEqual([
      "Groups: feed · open, 200 a second · starts 1:00 · measured from 1:15 · for 5m (up to 50 users) · 1 scenario",
      "        search · closed, 20 users · starts 0:00 · for 6m · 2 scenarios",
    ]);
  });

  it("says a ramp's stages, a closed group's iterations and pacing", () => {
    const resolved = groups({
      groups: {
        ramp: {
          select: "@a",
          startAt: "30s",
          model: { kind: "open", maxVus: 1, stages: [{ duration: "1m", target: 20 }, { duration: "4m", target: 20 }] },
        },
        paced: { select: "@b", model: { kind: "closed", vus: 1, iterations: 50, pacing: "2s" } },
      },
    });
    expect(groupHeaderLines(resolved)).toEqual([
      "Groups: ramp · open, 0 → 20 a second over 1m then 20 a second for 4m · starts 0:30 (up to 1 user) · 1 scenario",
      "        paced · closed, 1 user, an iteration every 2s · starts 0:00 · 50 iterations each · 1 scenario",
    ]);
  });

  it("leaves out a rate no group asks for, and a length no group plans", () => {
    const resolved = resolveLoadGroups({ groups: { paced: { select: "@b", model: { kind: "closed", vus: 2, iterations: 5 } } } });
    expect(groupLimitsLine(resolved)).toBe("Limits: 2 of 100 users at the peak (0:00), 15m");
  });
});

describe("a group's own stream (PF50)", () => {
  const picks = (seed: number, count = 12): string[] => {
    const pick = createPicker(["a", "b", "c"].map((item) => ({ item, weight: 1 })), seed);
    return Array.from({ length: count }, pick);
  };

  it("derives each group's seed from the worker's seed and the group's name, the same every time", () => {
    expect(groupSeed(1, "search")).toBe(groupSeed(1, "search"));
    expect(groupSeed(1, "search")).not.toBe(groupSeed(1, "feed"));
    expect(groupSeed(1, "search")).not.toBe(groupSeed(2, "search"));
    expect(picks(groupSeed(1, "search"))).not.toEqual(picks(groupSeed(1, "feed")));
  });
});
