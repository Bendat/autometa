import { describe, expect, it } from "vitest";

import type { LoadModel } from "./run-load";
import { mostWorkers, shareOf, splitGroup, splitModel } from "./split";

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

  it("divides an open model's rate, users and queue, and staggers the starts so arrivals interleave", () => {
    const model: LoadModel = {
      kind: "open",
      stages: [
        { durationMs: 10_000, from: 0, to: 20 },
        { durationMs: 60_000, from: 20, to: 20 },
      ],
      maxVus: 9,
      maxQueued: 4,
    };
    const second = splitModel(model, 2, 1);
    expect(second.model).toEqual({
      kind: "open",
      stages: [
        { durationMs: 10_000, from: 0, to: 10 },
        { durationMs: 60_000, from: 10, to: 10 },
      ],
      maxVus: 4,
      maxQueued: 2,
    });
    // 20 a second in all: one arrival every 50 ms, so the second worker starts 50 ms after the first.
    expect(second.offsetMs).toBe(50);
    expect(splitModel(model, 2, 0).offsetMs).toBe(0);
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
