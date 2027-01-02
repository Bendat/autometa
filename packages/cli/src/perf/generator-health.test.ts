import { describe, expect, it } from "vitest";

import { LATE_START_MS } from "@autometa/messages/internal";

import { GeneratorHealth, generatorLines, LOOP_DELAY_LIMIT_MS } from "./generator-health";

/** A delay monitor whose p99 each window is set by the test. */
const fakeMonitor = (p99sMs: number[]) => {
  let window = 0;
  return {
    enable: () => undefined,
    disable: () => undefined,
    reset: () => void (window += 1),
    percentile: () => (p99sMs[window] ?? 0) * 1e6,
  };
};

describe("generator health (PF25)", () => {
  const cpu = () => ({ user: 0, system: 0 });

  it("is healthy when the loop delay stays under the limit", () => {
    const health = new GeneratorHealth({ monitor: fakeMonitor([5, 60, 5, 8]), cpuUsage: cpu });
    for (let second = 0; second < 4; second += 1) health.tick();
    expect(health.summary()).toMatchObject({ windows: 4, loopDelayP99Ms: 60, overloadedWindows: 1, overloaded: false });
    expect(generatorLines(health.summary())).toEqual([]);
  });

  it("is overloaded once the p99 passes the limit for five windows running, and says so", () => {
    const health = new GeneratorHealth({ monitor: fakeMonitor([5, 70, 80, 90, 75, 60, 5]), cpuUsage: cpu });
    for (let second = 0; second < 7; second += 1) health.tick();
    expect(health.summary()).toMatchObject({ overloaded: true, overloadedWindows: 5, loopDelayP99Ms: 90 });
    expect(generatorLines(health.summary())).toEqual([
      "The load generator may have been the bottleneck: its event loop was held up by 90 ms (p99) for 5 s, so the latencies include its own queueing; fewer virtual users, or more workers, would measure the target more truly.",
    ]);
  });

  it("measures CPU over the load, in ms", () => {
    let calls = 0;
    const health = new GeneratorHealth({
      monitor: fakeMonitor([]),
      cpuUsage: (from?: { user: number; system: number }) => (from ? { user: 1_500_000, system: 500_000 } : { user: calls++, system: 0 }),
    });
    health.tick();
    expect(health.summary().cpuMs).toBe(2000);
  });
});

describe("a late start", () => {
  it("is later than the loop delay generator health holds healthy, so a healthy generator's jitter is never one", () => {
    expect(LATE_START_MS).toBe(LOOP_DELAY_LIMIT_MS);
  });
});
