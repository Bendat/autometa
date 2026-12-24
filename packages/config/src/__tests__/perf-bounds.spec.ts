import { describe, expect, it } from "vitest";

import { keepsWithin, readPerfBound } from "../perf-bounds";

describe("a perf bound, read", () => {
  it("gives a time in ms, a percentage as a fraction, a count and a rate as numbers", () => {
    expect(readPerfBound("p95", "< 300ms")).toMatchObject({ comparison: "<", figure: 300, text: "< 300ms", stopOnFail: false });
    expect(readPerfBound("p99", "<= 1.5s").figure).toBe(1500);
    expect(readPerfBound("max", "< 250").figure).toBe(250);
    expect(readPerfBound("errorRate", "< 1%").figure).toBeCloseTo(0.01);
    expect(readPerfBound("dropped", "= 0")).toMatchObject({ comparison: "=", figure: 0 });
    expect(readPerfBound("rate", ">= 20")).toMatchObject({ comparison: ">=", figure: 20 });
  });

  it("reads below as < with its stop rule: a 30s delay and a 10s hold by default (D-207)", () => {
    expect(readPerfBound("errorRate", { below: "5%", stopOnFail: true })).toMatchObject({
      comparison: "<",
      figure: 0.05,
      text: "< 5%",
      stopOnFail: true,
      delayMs: 30_000,
      holdMs: 10_000,
    });
    expect(readPerfBound("p99", { below: "1s", stopOnFail: { delay: "1m", hold: "5s" } })).toMatchObject({
      stopOnFail: true,
      delayMs: 60_000,
      holdMs: 5000,
    });
    expect(readPerfBound("p99", { below: "1s", stopOnFail: { hold: 2500 } })).toMatchObject({ delayMs: 30_000, holdMs: 2500 });
    expect(readPerfBound("p99", { below: "1s", stopOnFail: false })).toMatchObject({ stopOnFail: false });
  });

  it("reads a time's figure as any duration, and a bare one as ms", () => {
    expect(readPerfBound("p95", "< 1m30s").figure).toBe(90_000);
    expect(readPerfBound("p95", { below: "1h15m" }).figure).toBe(4_500_000);
    expect(() => readPerfBound("p95", "< soon")).toThrow(RangeError);
  });

  it("reads a bound padded with long runs of spaces, at once and the same", () => {
    const spaces = " ".repeat(50_000);
    expect(readPerfBound("p95", `${spaces}<${spaces}300ms${spaces}`)).toMatchObject({ comparison: "<", figure: 300 });
    expect(readPerfBound("errorRate", `<= 1${spaces}%`)).toMatchObject({ comparison: "<=", figure: 0.01 });
    expect(() => readPerfBound("p95", `<${spaces}`)).toThrow(RangeError);
  });

  it("compares a measured figure with it", () => {
    expect(keepsWithin(readPerfBound("p95", "< 300ms"), 299)).toBe(true);
    expect(keepsWithin(readPerfBound("p95", "< 300ms"), 300)).toBe(false);
    expect(keepsWithin(readPerfBound("rate", ">= 20"), 20)).toBe(true);
    expect(keepsWithin(readPerfBound("dropped", "= 0"), 1)).toBe(false);
  });
});
