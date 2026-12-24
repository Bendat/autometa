/**
 * The memory the kept exemplars take while a load runs (design performance-mode PF22): each process holds no more than
 * its byte budget of candidates, however many scenarios there are and however large their views. A file of its own: it
 * forces garbage collection to read the heap, and runs in a process of its own.
 */
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

import type { ScenarioView } from "@autometa/messages/view";
import { describe, expect, it } from "vitest";

import { boundedView } from "./exemplar-recorder";
import { ExemplarReservoir } from "./exemplars";

setFlagsFromString("--expose-gc");
const collect = runInNewContext("gc") as () => void;

/** The heap in use with no garbage in it. */
const heap = (): number => {
  collect();
  return process.memoryUsage().heapUsed;
};

/**
 * What an iteration with long output reads as, before it is cut: more log than a view keeps and long response bodies.
 * As text, so each iteration parses strings of its own, as each one's events carry their own.
 */
const SOURCE = JSON.stringify({
  version: 1,
  feature: { keyword: "Feature", name: "The café under load" },
  keyword: "Scenario",
  name: "Order a coffee",
  tags: [],
  attempts: [
    {
      attempt: 0,
      status: "failed",
      logs: [],
      items: [
        {
          kind: "step",
          text: "I order a coffee",
          status: "failed",
          logs: Array.from({ length: 100 }, () => ({ level: "info", source: "log", text: "x".repeat(2500), at: 1 })),
          attachments: Array.from({ length: 4 }, () => ({ mediaType: "text/plain", bytes: 40_000, body: "y".repeat(40_000) })),
          error: {
            name: "Error",
            message: "m".repeat(5000),
            frames: Array.from({ length: 30 }, (_, n) => ({ text: `at order (src/steps/cafe.ts:${n}:7)`, framework: false })),
          },
        },
      ],
    },
  ],
});

describe("the memory of a load's exemplar candidates", () => {
  it("stays under 24 MB of heap for 40 scenarios of ten error groups each, with maximum-size views", { timeout: 300_000 }, () => {
    let started = 0;
    const build = (): ScenarioView => boundedView(JSON.parse(SOURCE) as ScenarioView);
    const before = heap();
    const reservoir = new ExemplarReservoir();
    let peak = 0;
    const offer = (scenario: number, latencyMs: number, errorGroup?: string): void => {
      started += 1;
      reservoir.offer(
        `features/cafe.feature#Scenario ${scenario}`,
        {
          scenario: `Scenario ${scenario}`,
          group: "default",
          worker: 1,
          vu: 1,
          intendedMs: started,
          startMs: started,
          latencyMs,
          serviceMs: latencyMs,
          outcome: errorGroup === undefined ? "passed" : "failed",
          ...(errorGroup === undefined ? {} : { errorGroup }),
        },
        build
      );
    };
    for (let scenario = 0; scenario < 40; scenario += 1) {
      for (let group = 0; group < 10; group += 1) {
        for (let n = 0; n < 3; n += 1) offer(scenario, 20 + n, `Error: busy ${group}`);
      }
      // Slower and slower, then about the median: each finds its way into a list.
      for (let n = 0; n < 6; n += 1) offer(scenario, 500 + n);
      for (let n = 0; n < 12; n += 1) offer(scenario, 22 + (n % 3));
      peak = Math.max(peak, heap() - before);
    }

    expect(reservoir.size).toBeGreaterThan(20);
    expect(peak).toBeLessThan(24 * 1024 * 1024);
  });
});
