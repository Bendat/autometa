import { describe, expect, it } from "vitest";

import { AM3602, describeModel, resolveLoadModel } from "./model";

const refusalOf = (run: () => unknown): { code?: string; exitCode?: number; message: string } => {
  try {
    run();
  } catch (error) {
    return error as { code?: string; exitCode?: number; message: string };
  }
  throw new Error("nothing was refused");
};

describe("the load's model", () => {
  it("reads a closed model, durations as numbers of ms or strings", () => {
    expect(resolveLoadModel({ model: { kind: "closed", vus: 5, iterations: 20 } }).model).toEqual({
      kind: "closed",
      vus: 5,
      iterations: 20,
    });
    expect(resolveLoadModel({ model: { kind: "closed", vus: 5, duration: "2m", pacing: "500ms" } }).model).toEqual({
      kind: "closed",
      vus: 5,
      durationMs: 120_000,
      pacingMs: 500,
    });
  });

  it("reads an open model's rate as one steady stage, and its stages as ramps from the target before", () => {
    expect(resolveLoadModel({ model: { kind: "open", rate: 20, duration: "1m", maxVus: 50 } }).model).toEqual({
      kind: "open",
      stages: [{ durationMs: 60_000, from: 20, to: 20 }],
      maxVus: 50,
    });
    expect(
      resolveLoadModel({
        model: { kind: "open", maxVus: 50, stages: [{ duration: "30s", target: 40 }, { duration: 60_000, target: 40 }, { duration: "10s", target: 0 }] },
      }).model
    ).toEqual({
      kind: "open",
      stages: [
        { durationMs: 30_000, from: 0, to: 40 },
        { durationMs: 60_000, from: 40, to: 40 },
        { durationMs: 10_000, from: 40, to: 0 },
      ],
      maxVus: 50,
    });
  });

  it("takes the command line over the config", () => {
    const closed = { model: { kind: "closed" as const, vus: 5, iterations: 20 } };
    expect(resolveLoadModel(closed, { vus: 8, duration: "30s" }).model).toEqual({ kind: "closed", vus: 8, durationMs: 30_000 });
    expect(resolveLoadModel({ model: { kind: "closed", vus: 5, duration: "1m" } }, { iterations: 3 }).model).toEqual({
      kind: "closed",
      vus: 5,
      iterations: 3,
    });
    const open = { model: { kind: "open" as const, maxVus: 50, stages: [{ duration: "30s", target: 40 }] } };
    expect(resolveLoadModel(open, { rate: 10, duration: "20s", vus: 20 }).model).toEqual({
      kind: "open",
      stages: [{ durationMs: 20_000, from: 10, to: 10 }],
      maxVus: 20,
    });
  });

  it("refuses an override the model has no use for", () => {
    expect(refusalOf(() => resolveLoadModel({ model: { kind: "closed", vus: 5, iterations: 20 } }, { rate: 10 })).message).toBe(
      "--rate sets an open model's arrivals; this environment's perf.model is closed. Use --vus, --iterations or --duration."
    );
    expect(
      refusalOf(() => resolveLoadModel({ model: { kind: "open", rate: 5, duration: "1m", maxVus: 10 } }, { iterations: 3 })).message
    ).toBe("--iterations sets a closed model's length; this environment's perf.model is open. Use --rate, --duration or --vus.");
    expect(
      refusalOf(() => resolveLoadModel({ model: { kind: "open", maxVus: 10, stages: [{ duration: "30s", target: 4 }] } }, { duration: "1m" }))
        .message
    ).toBe("--duration needs --rate here: this environment's perf.model has stages, which set their own length.");
  });

  it("refuses a load above its limits, the defaults or the environment's own, as AM3602", () => {
    const above = refusalOf(() => resolveLoadModel({ model: { kind: "closed", vus: 101, iterations: 1 } }));
    expect(above).toMatchObject({ code: AM3602, exitCode: 2 });
    expect(above.message).toBe(
      "AM3602: The load asks for 101 virtual users, above its limit of 100. Raise environments.<name>.perf.limits.vus if the target can take it."
    );
    expect(refusalOf(() => resolveLoadModel({ model: { kind: "open", rate: 300, duration: "1m", maxVus: 10 } })).message).toContain(
      "300 arrivals a second, above its limit of 200"
    );
    expect(refusalOf(() => resolveLoadModel({ model: { kind: "closed", vus: 1, duration: "16m" } })).message).toContain(
      "16m, above its limit of 15m"
    );
    expect(
      resolveLoadModel({ model: { kind: "closed", vus: 250, duration: "20m" }, limits: { vus: 250, duration: "30m" } }).model
    ).toMatchObject({ vus: 250 });
    expect(refusalOf(() => resolveLoadModel({ model: { kind: "closed", vus: 1, duration: "14m" }, warmUp: "2m" })).message).toContain(
      "16m with its warm-up, above its limit of 15m"
    );
    expect(resolveLoadModel({ model: { kind: "closed", vus: 1, iterations: 3 }, warmUp: "15s" }).warmUpMs).toBe(15_000);
  });

  it("describes itself in one line for the run's header", () => {
    expect(describeModel({ kind: "closed", vus: 5, iterations: 20 })).toBe("closed: 5 virtual users, 20 iterations each");
    expect(describeModel({ kind: "closed", vus: 5, durationMs: 90_000, pacingMs: 500 })).toBe(
      "closed: 5 virtual users for 1m 30s, an iteration every 500ms"
    );
    expect(
      describeModel({
        kind: "open",
        maxVus: 50,
        stages: [
          { durationMs: 30_000, from: 0, to: 40 },
          { durationMs: 60_000, from: 40, to: 40 },
        ],
      })
    ).toBe("open: 0 → 40/s over 30s, 40/s for 1m, on up to 50 virtual users");
  });

  it("refuses a warm-up longer than the limit, whatever the model's length (PF36)", () => {
    const counted = { kind: "closed", vus: 1, iterations: 5 } as const;
    expect(() => resolveLoadModel({ model: counted, warmUp: "2m", limits: { duration: "1m" } })).toThrow(
      /2m of warm-up, above its limit of 1m/u
    );
    expect(() => resolveLoadModel({ model: counted, warmUp: "30s", limits: { duration: "1m" } })).not.toThrow();
  });
});
