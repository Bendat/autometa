import { describe, expect, it } from "vitest";

import type { LoadModel } from "./model";
import { arrivalOffsets } from "./schedule";
import { mostWorkers, shareOf, splitGroup, splitModel, type ModelShare } from "./split";

describe("sharing a load between workers (PF38)", () => {
  it("splits a closed model's users as evenly as can be, and nothing else", () => {
    const model: LoadModel = { kind: "closed", vus: 5, iterations: 20, pacingMs: 100 };
    const shares = [0, 1].map((k) => splitModel(model, 2, k));
    expect(shares.map((share) => share.model)).toEqual([
      { kind: "closed", vus: 3, iterations: 20, pacingMs: 100 },
      { kind: "closed", vus: 2, iterations: 20, pacingMs: 100 },
    ]);
    expect(shares.map((share) => share.offsetMs)).toEqual([0, 0]);
    expect([0, 1, 2].map((k) => shareOf(7, 3, k))).toEqual([3, 2, 2]);
  });

  it("deals an open model's arrivals out in turn, and divides its users and queue", () => {
    const model: LoadModel = {
      kind: "open",
      stages: [
        { durationMs: 10_000, from: 0, to: 20 },
        { durationMs: 60_000, from: 20, to: 20 },
      ],
      maxVus: 9,
      maxQueued: 4,
    };
    // The whole schedule on each worker, of which the second takes arrivals 1, 3, 5 and so on.
    expect(splitModel(model, 2, 1)).toEqual({ model: { ...model, maxVus: 4, maxQueued: 2, share: { of: 2, index: 1 } }, offsetMs: 0 });
    expect(splitModel(model, 2, 0).model.share).toEqual({ of: 2, index: 0 });
  });

  // What the workers send together is the load's own schedule, arrival for arrival: a ramp split by dividing its rate
  // would send a burst from every worker at each arrival its share reaches at once.
  const due = (share: ModelShare): number[] =>
    share.model.kind === "open" ? [...arrivalOffsets(share.model.stages, share.model.share)].map((at) => at + share.offsetMs) : [];

  it.each([
    ["a ramp from nothing", [{ durationMs: 10_000, from: 0, to: 20 }]],
    ["a steady rate", [{ durationMs: 2_000, from: 15, to: 15 }]],
    ["a ramp up, a hold and a ramp down", [
      { durationMs: 3_000, from: 2, to: 30 },
      { durationMs: 2_000, from: 30, to: 30 },
      { durationMs: 3_000, from: 30, to: 0 },
    ]],
  ] as const)("sends %s, split between workers, as the whole load would", (_name, stages) => {
    const model: LoadModel = { kind: "open", stages, maxVus: 12 };
    const whole = [...arrivalOffsets(stages)];
    for (const workers of [2, 3, 5]) {
      const together = Array.from({ length: workers }, (_, k) => due(splitModel(model, workers, k))).flat();
      expect(together.sort((a, b) => a - b)).toEqual(whole);
    }
  });

  it("splits a share again into shares of the whole schedule", () => {
    const model: LoadModel = { kind: "open", stages: [{ durationMs: 1_000, from: 12, to: 12 }], maxVus: 12 };
    const half = splitModel(model, 2, 1).model;
    expect(splitModel(half, 3, 2).model).toMatchObject({ share: { of: 6, index: 5 } });
  });

  it("refuses a share that is not one", () => {
    const model: LoadModel = { kind: "closed", vus: 2 };
    expect(() => splitModel(model, 2, 2)).toThrow(RangeError);
    expect(() => splitModel(model, 0, 0)).toThrow(RangeError);
    expect(mostWorkers(model)).toBe(2);
  });
});

describe("sharing a group between workers (PF49)", () => {
  it("puts one user on each of the first workers when a closed group has fewer users than workers", () => {
    const model: LoadModel = { kind: "closed", vus: 2, durationMs: 1000 };
    expect([0, 1, 2].map((k) => splitGroup(model, 3, k))).toEqual([
      { model: { kind: "closed", vus: 1, durationMs: 1000 }, offsetMs: 0 },
      { model: { kind: "closed", vus: 1, durationMs: 1000 }, offsetMs: 0 },
      undefined,
    ]);
  });

  it("gives an open group's rate to the workers that have a user for it, so no arrival is left without one", () => {
    const model: LoadModel = { kind: "open", stages: [{ durationMs: 1000, from: 20, to: 20 }], maxVus: 1 };
    expect(splitGroup(model, 2, 0)).toEqual({ model, offsetMs: 0 });
    expect(splitGroup(model, 2, 1)).toBeUndefined();
  });

  it("splits a group with users enough as a model is split", () => {
    const model: LoadModel = { kind: "open", stages: [{ durationMs: 1000, from: 20, to: 20 }], maxVus: 4 };
    expect(splitGroup(model, 2, 1)).toEqual(splitModel(model, 2, 1));
  });
});
