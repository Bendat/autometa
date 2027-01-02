import { describe, expect, it } from "vitest";

import { defineConfig } from "../config";
import { readPerfPeriods } from "../perf-periods";
import { findUnknownConfigKeys } from "../unknown-keys";

/** How every refusal of a duration says what one is. */
const GRAMMAR = "use a number of milliseconds or a string such as '500ms', '30s', '1.5h' or '1m30s'";

const base = {
  roots: { features: ["features"], steps: ["src/suite.ts"] },
};

const load = {
  targets: ["http://127.0.0.1:4000"],
  model: { kind: "closed" as const, vus: 5, iterations: 20 },
};

/** The issues' messages of what `defineConfig` throws for `environments.load.perf` set to `perf`. */
const refusal = (perf: unknown): string => {
  try {
    defineConfig({ default: base, environments: { load: { perf: perf as never } } });
  } catch (error) {
    const issues = (error as { issues?: Array<{ message: string }> }).issues;
    return issues ? issues.map((issue) => issue.message).join("\n") : String(error);
  }
  throw new Error("the config was accepted");
};

describe("an environment's perf block", () => {
  it("is the environment's own: the load environment resolves it, and default and the others have none", () => {
    const config = defineConfig({
      default: base,
      environments: { load: { perf: load }, ci: { test: { retries: 1 } } },
    });
    expect(config.resolve({ environment: "load" }).config.perf).toEqual(load);
    expect(config.resolve().config.perf).toBeUndefined();
    expect(config.resolve({ environment: "ci" }).config.perf).toBeUndefined();
  });

  it("is refused in default, which every environment inherits", () => {
    let issue: unknown;
    try {
      defineConfig({ default: { ...base, perf: load } as never });
    } catch (error) {
      issue = (error as { issues?: unknown[] }).issues?.[0];
    }
    expect(issue).toMatchObject({ path: ["default", "perf"], message: expect.stringContaining("perf belongs to an environment, not default") as unknown });
  });

  it("takes every key of the design's example, and none is unknown", () => {
    const perf = {
      targets: ["http://127.0.0.1:4000", "https://*.staging.example.test"],
      model: { kind: "open" as const, stages: [{ duration: "1m", target: 20 }, { duration: "4m", target: 20 }], maxVus: 40 },
      warmUp: "15s",
      limits: { vus: 50, rate: 100, duration: "10m" },
      thresholds: {
        run: { errorRate: "< 1%", dropped: "= 0" },
        scenarios: { "Ordering › Order a drink": { p95: "< 500ms", rate: ">= 5" } },
        steps: { "I place an order for {string}": { p95: "< 300ms" } },
        operations: { createOrder: { p99: { below: "1s", stopOnFail: { delay: "30s", hold: "10s" } } } },
      },
    };
    const input = { default: base, environments: { load: { perf } } };
    const config = defineConfig(input);
    expect(config.resolve({ environment: "load" }).config.perf).toEqual(perf);
    expect(findUnknownConfigKeys(input)).toEqual([]);
  });

  it("needs at least one target, each an origin with no path", () => {
    expect(refusal({ ...load, targets: [] })).toContain("perf.targets must list at least one origin");
    for (const target of ["127.0.0.1:4000", "http://127.0.0.1:4000/api", "ftp://example.test", "http://*"]) {
      expect(refusal({ ...load, targets: [target] })).toContain("a target is an origin");
    }
    for (const target of ["http://localhost", "http://[::1]:4000", "https://*.staging.example.test:8443"]) {
      expect(() => defineConfig({ default: base, environments: { load: { perf: { ...load, targets: [target] } } } })).not.toThrow();
    }
  });

  const targeting = (target: string) => () =>
    defineConfig({ default: base, environments: { load: { perf: { ...load, targets: [target] } } } });

  it("refuses a target's port over 65535", () => {
    for (const target of ["http://127.0.0.1:65536", "https://*.staging.example.test:99999", "http://[::1]:70000"]) {
      expect(refusal({ ...load, targets: [target] })).toContain("a target's port is 65535 or less");
    }
    expect(targeting("http://127.0.0.1:65535")).not.toThrow();
  });

  it("refuses a wildcard on an IP address", () => {
    for (const target of ["https://*.[2001:db8::1]", "http://*.127.0.0.1:4000"]) {
      expect(refusal({ ...load, targets: [target] })).toContain("a *. wildcard takes a host name, not an IP address");
    }
    for (const target of ["https://*.staging.example.test", "https://[2001:db8::1]", "https://[2001:db8::1]:8443"]) {
      expect(targeting(target)).not.toThrow();
    }
  });

  it("refuses a target that is not an address a URL can hold", () => {
    for (const target of ["http://[:::]", "http://999.999.999.999"]) {
      expect(refusal({ ...load, targets: [target] })).toContain("a target is an origin");
    }
  });

  it("refuses a closed load with neither iterations nor a duration, or with both", () => {
    expect(refusal({ ...load, model: { kind: "closed", vus: 5 } })).toContain("iterations or a duration, one of the two");
    expect(refusal({ ...load, model: { kind: "closed", vus: 5, iterations: 2, duration: "1m" } })).toContain(
      "iterations or a duration, one of the two"
    );
  });

  it("refuses an open load without a rate and a duration, or stages", () => {
    const open = { kind: "open", maxVus: 10 };
    expect(refusal({ ...load, model: open })).toContain("a rate and a duration, or stages");
    expect(refusal({ ...load, model: { ...open, rate: 5 } })).toContain("a rate and a duration, or stages");
    expect(refusal({ ...load, model: { ...open, rate: 5, duration: "1m", stages: [{ duration: "1m", target: 5 }] } })).toContain(
      "a rate and a duration, or stages"
    );
  });

  it("refuses a bound that is not a comparison and a figure", () => {
    expect(refusal({ ...load, thresholds: { run: { errorRate: "1%" } } })).toContain("a bound is a comparison and a figure");
    expect(refusal({ ...load, thresholds: { operations: { createOrder: { p99: { below: "< 1s" } } } } })).toContain(
      "below takes a figure"
    );
  });

  it("refuses a metric its target does not have, and names the ones it has", () => {
    expect(refusal({ ...load, thresholds: { steps: { "I order an {word}": { p95: "< 1s", dropped: "= 0" } } } })).toContain(
      '"dropped" is not a metric of one of the steps: the metrics are p50, p90, p95, p99, p99.9, max, mean, errorRate, errors'
    );
    expect(refusal({ ...load, thresholds: { run: { p96: "< 1s" } } })).toContain('"p96" is not a metric of the run');
  });

  it("refuses a figure in the wrong unit for its metric: a time, a percentage, a count or a rate", () => {
    expect(refusal({ ...load, thresholds: { run: { p95: "< 5%" } } })).toContain(
      'p95 is a time: write its figure in ms, s, m or h (a bare number is ms), not "< 5%"'
    );
    expect(refusal({ ...load, thresholds: { run: { errorRate: "< 0.01" } } })).toContain(
      'errorRate is a percentage: write its figure with %, such as "< 1%", not "< 0.01"'
    );
    expect(refusal({ ...load, thresholds: { run: { dropped: "= 0ms" } } })).toContain(
      'dropped is a count: write its figure as a number, not "= 0ms"'
    );
    expect(refusal({ ...load, thresholds: { scenarios: { "Ordering › Order a drink": { rate: { below: "5%" } } } } })).toContain(
      'rate is a rate a second: write its figure as a number, not "5%"'
    );
    expect(() =>
      defineConfig({
        default: base,
        environments: {
          load: { perf: { ...load, thresholds: { run: { p95: "< 300", errorRate: "< 1%", errors: "<= 3", rate: ">= 20" } } } },
        },
      })
    ).not.toThrow();
  });

  it("refuses an stopOnFail delay or hold that is not a time, and the old delay beside below (D-207)", () => {
    expect(refusal({ ...load, thresholds: { run: { errorRate: { below: "5%", stopOnFail: { hold: "10%" } } } } })).toContain(
      `AM1007: "10%" is not a duration: ${GRAMMAR}`
    );
    expect(refusal({ ...load, thresholds: { run: { errorRate: { below: "5%", stopOnFail: { delay: "soon" } } } } })).toContain(
      `AM1007: "soon" is not a duration: ${GRAMMAR}`
    );
    expect(refusal({ ...load, thresholds: { run: { errorRate: { below: "5%", stopOnFail: { hold: 0 } } } } })).toContain(
      `AM1007: 0 is not a duration: ${GRAMMAR}, above 0`
    );
    expect(refusal({ ...load, thresholds: { run: { errorRate: { below: "5%", stopOnFail: true, delay: "1m" } } } })).toContain(
      "delay belongs in stopOnFail: { delay, hold }"
    );
  });

  it('takes assertionRecords "smoke" or "all", and refuses another value', () => {
    for (const assertionRecords of ["smoke", "all"]) {
      const perf = { ...load, assertionRecords };
      const config = defineConfig({ default: base, environments: { load: { perf: perf as never } } });
      expect(config.resolve({ environment: "load" }).config.perf).toEqual(perf);
      expect(findUnknownConfigKeys({ default: base, environments: { load: { perf } } })).toEqual([]);
    }
    expect(refusal({ ...load, assertionRecords: "every" })).toContain("Invalid enum value. Expected 'smoke' | 'all', received 'every'");
  });

  it("refuses a duration that is not one", () => {
    expect(refusal({ ...load, warmUp: "soon" })).toContain(`AM1007: "soon" is not a duration: ${GRAMMAR}`);
  });

  it("takes the grace a stopped load waits for its iterations, no time at all included (D-228)", () => {
    for (const grace of ["10s", "2m", 0, "0s"]) {
      const perf = { ...load, grace };
      expect(findUnknownConfigKeys({ default: base, environments: { load: { perf } } }), String(grace)).toEqual([]);
      expect(defineConfig({ default: base, environments: { load: { perf } } }).resolve({ environment: "load" }).config.perf).toEqual(perf);
    }
    expect(refusal({ ...load, grace: "soon" })).toContain(`AM1007: "soon" is not a duration: ${GRAMMAR}`);
  });
});

describe("an environment's perf.groups (D-220)", () => {
  const { model, ...without } = load;
  const groups = {
    feed: {
      select: "@feed",
      startAt: "1m",
      warmUp: "15s",
      model: { kind: "open" as const, rate: 20, duration: "5m", maxVus: 10 },
    },
    search: { select: "@search and not @slow", model },
  };

  it("takes a load of groups, each with its expression, model, start and warm-up, and none is unknown", () => {
    const input = { default: base, environments: { load: { perf: { ...without, groups, warmUp: "5s" } } } };
    const config = defineConfig(input);
    expect(config.resolve({ environment: "load" }).config.perf).toEqual({ ...without, groups, warmUp: "5s" });
    expect(findUnknownConfigKeys(input)).toEqual([]);
  });

  it("takes model or groups, one of the two", () => {
    expect(refusal({ ...load, groups })).toContain("perf takes model or groups, one of the two");
    expect(refusal(without)).toContain("perf takes model or groups, one of the two");
  });

  it("refuses no groups at all, and a group with no name", () => {
    expect(refusal({ ...without, groups: {} })).toContain("perf.groups holds at least one group");
    expect(refusal({ ...without, groups: { "": groups.search } })).toContain("a group needs a name");
  });

  it("refuses a group with no expression, a blank one or one that does not parse", () => {
    expect(refusal({ ...without, groups: { feed: { model } } })).toContain("Required");
    expect(refusal({ ...without, groups: { feed: { select: " ", model } } })).toContain("an expression cannot be blank");
    expect(refusal({ ...without, groups: { feed: { select: "@a and", model } } })).toContain("Invalid tag expression");
  });

  it("checks a group's model as perf.model is checked", () => {
    expect(refusal({ ...without, groups: { feed: { select: "@feed", model: { kind: "closed", vus: 5 } } } })).toContain(
      "iterations or a duration, one of the two"
    );
  });

  it("starts a group at zero or later", () => {
    for (const startAt of [0, "0s", "90s", 1500]) {
      expect(() =>
        defineConfig({ default: base, environments: { load: { perf: { ...without, groups: { a: { select: "@a", model, startAt } } } } } })
      ).not.toThrow();
    }
    expect(refusal({ ...without, groups: { a: { select: "@a", model, startAt: -1 } } })).not.toBe("");
    expect(refusal({ ...without, groups: { a: { select: "@a", model, startAt: "soon" } } })).toContain(
      `AM1007: "soon" is not a duration: ${GRAMMAR}`
    );
  });

  it("reports a key a group does not have", () => {
    const input = { default: base, environments: { load: { perf: { ...without, groups: { a: { select: "@a", model, weight: 2 } } } } } };
    expect(findUnknownConfigKeys(input as never)).toEqual([expect.objectContaining({ key: "weight", parent: "environments.load.perf.groups.a" })]);
  });
});

describe("an environment's perf.periods (D-220)", () => {
  const periods = {
    "API alone": { from: "0s", to: "1m", baseline: true as const },
    "API under the feed": { from: "1m30s", to: "6m" },
  };
  const bounds = { run: { errorRate: "< 1%" }, operations: { searchMenu: { p95: "< 500ms" } } };

  it("takes named periods and thresholds nested under a period's name, and none is unknown", () => {
    const perf = { ...load, periods, thresholds: { periods: { "API under the feed": bounds } } };
    const input = { default: base, environments: { load: { perf } } };
    expect(defineConfig(input).resolve({ environment: "load" }).config.perf).toEqual(perf);
    expect(findUnknownConfigKeys(input)).toEqual([]);
  });

  it("reads each period's times in ms: one unit, hours, minutes and seconds together, or a number", () => {
    const written = {
      first: { from: 0, to: "90s" },
      second: { from: "1m30s", to: "1h2m3s", baseline: true as const },
      third: { from: "1h2m3s", to: 4_000_000 },
    };
    expect(readPerfPeriods(written)).toEqual([
      { name: "first", fromMs: 0, toMs: 90_000 },
      { name: "second", fromMs: 90_000, toMs: 3_723_000, baseline: true },
      { name: "third", fromMs: 3_723_000, toMs: 4_000_000 },
    ]);
    expect(readPerfPeriods(undefined)).toEqual([]);
  });

  it("refuses a period with no times, a time that is not one, a baseline that is not true, and no name", () => {
    expect(refusal({ ...load, periods: { a: { from: "0s" } } })).not.toBe("");
    expect(refusal({ ...load, periods: { a: { from: "soon", to: "1m" } } })).toContain("is not a duration");
    expect(refusal({ ...load, periods: { a: { from: "0s", to: "30s1m" } } })).toContain("is not a duration");
    expect(refusal({ ...load, periods: { a: { from: -1, to: "1m" } } })).not.toBe("");
    expect(refusal({ ...load, periods: { a: { from: "0s", to: "1m", baseline: false } } })).not.toBe("");
    expect(refusal({ ...load, periods: { "": { from: "0s", to: "1m" } } })).toContain("a period needs a name");
  });

  it("checks a period's thresholds as the load's are checked, and nests no periods in them", () => {
    expect(refusal({ ...load, periods, thresholds: { periods: { "API alone": { run: { p95: "< 1%" } } } } })).toContain("p95 is a time");
    expect(refusal({ ...load, periods, thresholds: { periods: { "API alone": { steps: { x: { rate: "> 1" } } } } } })).toContain(
      '"rate" is not a metric'
    );
    const nested = { default: base, environments: { load: { perf: { ...load, periods, thresholds: { periods: { "API alone": { periods: {} } } } } } } };
    expect(findUnknownConfigKeys(nested as never)).toEqual([
      expect.objectContaining({ key: "periods", parent: "environments.load.perf.thresholds.periods.API alone" }),
    ]);
  });
});
