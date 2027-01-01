import { describe, expect, it } from "vitest";

import { cafeOverTime, cafeSeries, FIELDS, NOTHING } from "../__tests__/load-series.js";
import { cafeLoad, groupOf } from "../__tests__/load-summary.js";
import { seriesOf, thresholdP95 } from "./load-series.js";

/** The value, which the test knows is there. */
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("expected a value");
  return value;
}

const view = (record = cafeOverTime()) => {
  const found = seriesOf(record);
  if (!found) throw new Error("expected a series");
  return found;
};

/** The café's series with other p95s, and no threshold pointing at a scenario. */
const ungatedSeries = (
  p95: (point: ReturnType<typeof cafeSeries>["points"][number]) => ReturnType<typeof cafeSeries>["points"][number]["p95"],
  thresholdScenarios: (number | null)[] = []
) => ({ ...cafeSeries((point) => ({ ...point, p95: p95(point) })), thresholdScenarios });

describe("a load over time", () => {
  it("reads a threshold's p95 from the scenario it points at, or from its own place among the rest", () => {
    const series = cafeSeries((point) => ({ ...point, p95: { thresholds: [null, 210, 211], scenarios: [230, 90] } }));
    const [point] = series.points;
    // The fourth threshold bounds "Read the menu", the second scenario.
    expect([0, 1, 2, 3].map((at) => thresholdP95(series, at)(must(point)))).toEqual([undefined, 210, 211, 90]);
    // A pointer between two others does not move their places.
    const between = { ...series, thresholdScenarios: [null, 0, null, null] };
    expect([0, 1, 2, 3].map((at) => thresholdP95(between, at)(must(point)))).toEqual([undefined, 230, 210, 211]);
  });

  it("is absent without a series, or with a single window", () => {
    expect(seriesOf(cafeLoad())).toBeUndefined();
    const one = cafeSeries();
    expect(seriesOf(cafeOverTime({ series: { ...one, points: one.points.slice(0, 1) } }))).toBeUndefined();
  });

  it("opens by itself for two groups or a period, and not otherwise", () => {
    expect(view().open).toBe(true);
    const single = {
      groups: [groupOf({ kind: "closed", vus: 1, durationMs: 60_000 })],
      scenarios: cafeLoad().scenarios,
      series: {
        windowMs: 1000,
        groupFields: FIELDS,
        thresholdScenarios: [],
        points: [0, 1].map((at) => ({
          t: at * 1000,
          groups: [NOTHING],
          p95: { thresholds: [], scenarios: [40, 20] },
        })),
      },
    };
    expect(view(cafeLoad(single)).open).toBe(false);
    expect(view(cafeLoad({ ...single, periods: cafeOverTime().periods as [] })).open).toBe(true);
  });

  it("draws each group's completed a second while it runs, and an open group's planned rate", () => {
    const [search, feed] = view().rate.lines;
    expect([search?.name, feed?.name]).toEqual(["search", "feed"]);
    expect(search?.values[0]).toBe(100);
    expect(search?.planned).toBeUndefined();
    expect([feed?.values[19], feed?.values[20], feed?.values[49], feed?.values[50]]).toEqual([
      undefined,
      201,
      201,
      undefined,
    ]);
    expect([feed?.planned?.[19], feed?.planned?.[20], feed?.planned?.[49], feed?.planned?.[50]]).toEqual([
      undefined,
      200,
      200,
      undefined,
    ]);
  });

  it("plans a ramp's rate as its mean over the window", () => {
    const record = cafeOverTime();
    const feed = { ...must(record.groups[1]), model: { kind: "open" as const, maxVus: 10, stages: [{ durationMs: 30_000, from: 0, to: 300 }] } };
    const [, ramp] = view(cafeOverTime({ groups: [must(record.groups[0]), feed] })).rate.lines;
    expect([ramp?.planned?.[20], ramp?.planned?.[49]]).toEqual([5, 295]);
  });

  it("draws one p95 line per gated target, with each of its bounds", () => {
    const { lines, bounds } = view().latency;
    expect(lines.map((line) => line.name)).toEqual(["searchMenu", "Read the menu"]);
    expect(lines[0]?.values.slice(19, 21)).toEqual([210, 470]);
    expect(bounds.map((bound) => [bound.label, bound.value, bound.failed])).toEqual([
      ["searchMenu < 500ms", 500, false],
      ["searchMenu p99 < 800ms", 800, false],
      ["Read the menu < 80ms", 80, true],
    ]);
    expect(bounds[0]).toMatchObject({ fromMs: 0, toMs: 60_000 });
  });

  it("draws a period's bound over that period alone", () => {
    const record = cafeOverTime();
    const bounded = cafeOverTime({
      thresholds: record.thresholds.map((each) => (each.target === "scenario" ? { ...each, period: "Under the feed" } : each)),
    });
    expect(view(bounded).latency.bounds.at(-1)).toMatchObject({ fromMs: 20_000, toMs: 50_000 });
  });

  it("leaves out a period the load never reached, and its bounds, where a stopped load ends before it", () => {
    const record = cafeOverTime();
    // The load's 60 windows end at 60 s; "Late" was to start at 70 s.
    const late = { ...must(record.periods?.[0]), name: "Late", fromMs: 70_000, toMs: 90_000 };
    const reached = cafeOverTime({
      periods: [...(record.periods ?? []), late],
      thresholds: record.thresholds.map((each) => (each.target === "scenario" ? { ...each, period: "Late" } : each)),
    });
    const { periods, latency } = must(seriesOf(reached));
    expect(periods.map((period) => period.name)).toEqual(["Café alone", "Under the feed"]);
    expect(latency.bounds.map((bound) => bound.label)).toEqual(["searchMenu < 500ms", "searchMenu p99 < 800ms"]);
    expect(latency.bounds.every((bound) => bound.fromMs < bound.toMs)).toBe(true);
  });

  it("draws the scenarios' p95 only when no threshold bounds a time, the four slowest of many", () => {
    const record = cafeOverTime();
    const ungated = view(cafeOverTime({ thresholds: [must(record.thresholds[0])], series: ungatedSeries((point) => ({ ...point.p95, thresholds: [null] }), [null]) }));
    expect(ungated.latency.lines.map((line) => line.name)).toEqual(["Order a coffee", "Read the menu"]);
    expect(ungated.latency.bounds).toEqual([]);
    const [order] = record.scenarios;
    const many = view(
      cafeOverTime({
        thresholds: [],
        scenarios: Array.from({ length: 6 }, (_, at) => ({ ...must(order), scenario: `Menu › Dish ${at}` })),
        series: ungatedSeries(() => ({ thresholds: [], scenarios: [1, 2, 3, 4, 5, 6] })),
      })
    );
    expect(many.latency.lines.map((line) => line.name)).toEqual(["Dish 0", "Dish 1", "Dish 2", "Dish 3"]);
    expect(many.latency.note).toBe("The 4 slowest of 6 scenarios. A threshold on a target gives it a line of its own.");
  });

  describe("two features' scenarios of one full name", () => {
    const record = cafeOverTime();
    const [order, menu] = record.scenarios;
    const twins = [
      { ...must(order), scenario: "Café › Order a coffee", uri: "features/counter.feature" },
      { ...must(menu), scenario: "Café › Order a coffee", uri: "features/terrace.feature" },
    ];

    it("are told apart by their feature files, with nothing gated", () => {
      const ungated = view(cafeOverTime({ thresholds: [], scenarios: twins, series: ungatedSeries((point) => ({ ...point.p95, thresholds: [] })) }));
      expect(ungated.latency.lines.map((line) => line.name)).toEqual([
        "Café › Order a coffee (features/counter.feature)",
        "Café › Order a coffee (features/terrace.feature)",
      ]);
    });

    it("are told apart by their feature files when each is bounded, line and bound alike", () => {
      const bound = (uri: string) =>
        ({ target: "scenario", name: "Café › Order a coffee", uri, metric: "p95", bound: "< 80ms", comparison: "<", figure: 80, measured: 95, passed: false }) as const;
      const gated = view(
        cafeOverTime({
          scenarios: twins,
          thresholds: [bound("features/counter.feature"), bound("features/terrace.feature")],
          series: ungatedSeries((point) => point.p95, [0, 1]),
        })
      );
      expect(gated.latency.lines.map((line) => line.name)).toEqual([
        "Café › Order a coffee (features/counter.feature)",
        "Café › Order a coffee (features/terrace.feature)",
      ]);
      expect(gated.latency.bounds.map((each) => each.label)).toEqual([
        "Café › Order a coffee (features/counter.feature) < 80ms",
        "Café › Order a coffee (features/terrace.feature) < 80ms",
      ]);
    });

    it("keep their full names where two rules of one feature share an own name", () => {
      const rules = [
        { ...must(order), scenario: "Café › Rule A › Search", uri: "features/cafe.feature" },
        { ...must(menu), scenario: "Café › Rule B › Search", uri: "features/cafe.feature" },
      ];
      const ungated = view(cafeOverTime({ thresholds: [], scenarios: rules, series: ungatedSeries((point) => ({ ...point.p95, thresholds: [] })) }));
      expect(ungated.latency.lines.map((line) => line.name)).toEqual(["Café › Rule A › Search", "Café › Rule B › Search"]);
      const bare = rules.map(({ uri: _, ...rest }) => rest);
      const unnamed = view(cafeOverTime({ thresholds: [], scenarios: bare, series: ungatedSeries((point) => ({ ...point.p95, thresholds: [] })) }));
      expect(unnamed.latency.lines.map((line) => line.name)).toEqual(["Café › Rule A › Search", "Café › Rule B › Search"]);
    });

    it("keep their own names where those differ, and their full names where only the feature's do", () => {
      const apart = [
        { ...must(order), scenario: "Counter › Order a coffee", uri: "features/counter.feature" },
        { ...must(menu), scenario: "Terrace › Order a coffee", uri: "features/terrace.feature" },
      ];
      const ungated = view(cafeOverTime({ thresholds: [], scenarios: apart, series: ungatedSeries((point) => ({ ...point.p95, thresholds: [] })) }));
      expect(ungated.latency.lines.map((line) => line.name)).toEqual(["Counter › Order a coffee", "Terrace › Order a coffee"]);
    });
  });

  it("says why there is no p95 line for a load of many scenarios with nothing gated", () => {
    const { latency } = view(
      cafeOverTime({ thresholds: [], series: ungatedSeries(() => ({ thresholds: [] })) })
    );
    expect(latency.lines).toEqual([]);
    expect(latency.note).toBe("Above 40 scenarios, a p95 over time is kept only for what a threshold bounds.");
  });

  it("marks each group's declared start, the periods, and the windows with errors or drops", () => {
    const { starts, periods, flags } = view();
    expect(starts).toEqual([
      { name: "search", atMs: 0 },
      { name: "feed", atMs: 20_000 },
    ]);
    expect(periods).toEqual([
      { name: "Café alone", fromMs: 0, toMs: 20_000 },
      { name: "Under the feed", fromMs: 20_000, toMs: 50_000 },
    ]);
    expect(flags).toEqual([
      { at: 30, text: "3 errors at 0:30" },
      { at: 31, text: "2 dropped at 0:31" },
    ]);
  });

  it("reads each window: an open group's rate, a closed group's users, each target's p95", () => {
    const { readings } = view();
    expect(readings[20]).toBe(
      "0:20–0:21 · in Under the feed · search 20 users · feed 201/s · searchMenu p95 470 ms · Read the menu p95 90 ms"
    );
    expect(readings[0]).toBe(
      "0:00–0:01 · in Café alone · search 20 users · feed not started · searchMenu p95 210 ms · Read the menu p95 –"
    );
    expect(readings[30]).toContain("feed 201/s, 3 errors");
    expect(readings[31]).toContain("feed 201/s, 2 dropped");
    expect(readings[55]).toContain("feed ended");
    // Outside every period, none is named.
    expect(readings[50]).toMatch(/^0:50–0:51 · search 20 users /);
  });

  it("names the period most of a window is in, where one begins part way through it", () => {
    const record = cafeOverTime();
    const periods = (record.periods ?? []).map((period) =>
      period.name === "Under the feed" ? { ...period, fromMs: 20_700 } : { ...period, toMs: 20_700 }
    );
    const { readings } = view(cafeOverTime({ periods }));
    expect(readings[20]).toContain(" · in Café alone · ");
    expect(readings[21]).toContain(" · in Under the feed · ");
  });
});
