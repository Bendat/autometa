import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createPicker,
  runClosed,
  runOpen,
  type ClosedModelOptions,
  type CompletedIteration,
  type DriverClock,
  type OpenModelOptions,
} from "./driver";

/** Fake timers drive `setTimeout` and `performance.now`, so a load of seconds runs in no time and to the millisecond. */
const clock: DriverClock = {
  now: () => performance.now(),
  sleep: (ms, signal) =>
    new Promise((resolve) => {
      const timer = setTimeout(resolve, Math.max(0, ms));
      signal?.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true }
      );
    }),
};

const sleepFor = (ms: number) => () => clock.sleep(ms);

/** What arrived and what was dropped, counted from a driver's callbacks as a load counts them: each started, each dropped. */
type Counts = { arrived: number; dropped: number };
const counting = <O extends { iterate: (...args: never[]) => unknown; onDrop?: (due: number) => void }>(options: O) => {
  const counts: Counts = { arrived: 0, dropped: 0 };
  const iterate = ((...args: Parameters<O["iterate"]>) => {
    counts.arrived += 1;
    return options.iterate(...args);
  }) as O["iterate"];
  const onDrop = (due: number): void => {
    counts.arrived += 1;
    counts.dropped += 1;
    options.onDrop?.(due);
  };
  return { counts, options: { ...options, iterate, onDrop } };
};
const countedOpen = async <T, R>(options: OpenModelOptions<T, R>): Promise<Counts> => {
  const counted = counting(options);
  await runOpen(counted.options);
  return counted.counts;
};
const countedClosed = async <T, R>(options: ClosedModelOptions<T, R>): Promise<Counts> => {
  const counted = counting(options);
  await runClosed(counted.options);
  return counted.counts;
};

describe("the load driver", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Runs `start` while advancing the fake clock until it settles. */
  const settle = async <T>(start: Promise<T>): Promise<T> => {
    let done = false;
    const result = start.finally(() => {
      done = true;
    });
    // One that rejects does so while the clock is advanced: it is handled from the start.
    result.catch(() => undefined);
    while (!done) {
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(1);
    }
    return result;
  };

  it("waits for no paced slot that falls after the duration", async () => {
    // One iteration an hour for a second: the second slot is past the duration, so the user stops after the first.
    let ended = false;
    const running = countedClosed({
      clock,
      vus: 1,
      durationMs: 1000,
      pacingMs: 3_600_000,
      pick: () => "Order a drink",
      iterate: () => undefined,
      onIteration: () => undefined,
    }).then((summary) => {
      ended = true;
      return summary;
    });
    await vi.advanceTimersByTimeAsync(1001);
    expect(ended).toBe(true);
    expect(await running).toEqual({ arrived: 1, dropped: 0 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("starts no paced iteration whose wait woke after the ceiling, and says the ceiling cut it", async () => {
    // A timer that wakes 60 ms late: the third slot, due at 200 ms, is woken at 260 ms, past a ceiling at 250 ms.
    const late: DriverClock = { now: clock.now, sleep: (ms) => clock.sleep(ms + 60) };
    const t0 = clock.now();
    const started: number[] = [];
    let cuts = 0;
    await settle(
      countedClosed({
        clock: late,
        vus: 1,
        iterations: 5,
        pacingMs: 100,
        until: t0 + 250,
        onCut: () => (cuts += 1),
        pick: () => "Order a drink",
        iterate: () => void started.push(clock.now() - t0),
        onIteration: () => undefined,
      })
    );
    expect(started).toEqual([0, 160]);
    expect(cuts).toBe(1);
  });

  describe("a start's lateness", () => {
    /** A clock whose timers wake `lateMs` after they were due: the lateness a busy event loop gives a start. */
    const wakingLate = (lateMs: number): DriverClock => {
      let shift = 0;
      return {
        now: () => clock.now() + shift,
        sleep: async (ms, signal) => {
          await clock.sleep(ms, signal);
          shift += lateMs;
        },
      };
    };
    const secondStart = async (lateMs: number, model: "paced" | "open"): Promise<CompletedIteration<string>> => {
      const done: CompletedIteration<string>[] = [];
      const common = { clock: wakingLate(lateMs), pick: () => "s", iterate: () => undefined, onIteration: (i: CompletedIteration<string>) => void done.push(i) };
      await settle(
        model === "paced"
          ? countedClosed({ ...common, vus: 1, iterations: 2, pacingMs: 100 })
          : countedOpen({ ...common, stages: [{ durationMs: 200, from: 10, to: 10 }], maxVus: 1 })
      );
      // The first starts at 0, with no wait; the second is due at 100 ms, and its timer wakes `lateMs` after.
      expect(done[1]?.dueAt).toBe(100);
      return done[1] as CompletedIteration<string>;
    };

    it.each(["paced", "open"] as const)("is timer jitter up to 50 ms, not a late start: %s", async (model) => {
      for (const lateMs of [0.5, 5, 15, 49.9, 50]) {
        // eslint-disable-next-line no-await-in-loop -- one load at a time, on the one fake clock
        const started = await secondStart(lateMs, model);
        expect(started.startedAt - started.dueAt).toBeCloseTo(lateMs, 6);
        expect(started.late).toBe(false);
      }
    });

    it.each(["paced", "open"] as const)("is a late start past 50 ms, and its latency still counts from when it was due: %s", async (model) => {
      for (const lateMs of [50.5, 120]) {
        // eslint-disable-next-line no-await-in-loop -- one load at a time, on the one fake clock
        const started = await secondStart(lateMs, model);
        expect(started.late).toBe(true);
        expect(started.latencyMs).toBeCloseTo(lateMs, 6);
      }
    });
  });

  describe("an open model that is stopped, or fails", () => {
    const stages = [{ durationMs: 1000, from: 10, to: 10 }];

    it("starts no arrival that was waiting for a virtual user, and counts it neither as arrived nor dropped", async () => {
      const controller = new AbortController();
      const drops: number[] = [];
      let started = 0;
      setTimeout(() => controller.abort(), 250);
      const summary = await settle(
        countedOpen({
          clock,
          stages,
          maxVus: 1,
          maxQueued: 5,
          signal: controller.signal,
          pick: () => "Order a drink",
          iterate: async () => {
            started += 1;
            await clock.sleep(500);
          },
          onIteration: () => undefined,
          onDrop: (due) => void drops.push(due),
        })
      );
      expect(started).toBe(1);
      expect(summary).toEqual({ arrived: 1, dropped: 0 });
      expect(drops).toEqual([]);
    });

    it("returns only once every iteration it started has ended", async () => {
      let ended = 0;
      const summary = await settle(
        countedOpen({
          clock,
          stages,
          maxVus: 20,
          pick: () => "Order a drink",
          iterate: () => clock.sleep(5000),
          onIteration: () => void (ended += 1),
        })
      );
      expect(ended).toBe(summary.arrived);
      expect(ended).toBeGreaterThan(5);
    });

    it("stops arriving once an iteration fails, lets those running end, then rejects with what the first threw", async () => {
      // Ten a second: the first arrival, at 0, serves for 300 ms; the second, at 100 ms, fails at 150 ms.
      let started = 0;
      const done: CompletedIteration<string>[] = [];
      let rejectedAt: number | undefined;
      await expect(
        settle(
          countedOpen({
            clock,
            stages,
            maxVus: 2,
            pick: () => "Order a drink",
            iterate: async () => {
              started += 1;
              if (started === 1) return clock.sleep(300);
              await clock.sleep(50);
              throw new Error(`iteration ${String(started)} failed`);
            },
            onIteration: (iteration) => void done.push(iteration),
          }).catch((error: unknown) => {
            rejectedAt = clock.now();
            throw error;
          })
        )
      ).rejects.toThrow("iteration 2 failed");
      expect(started).toBe(2);
      // The long one ran its course, and its sample was taken.
      expect(done.map((iteration) => iteration.serviceMs)).toEqual([300]);
      expect(rejectedAt).toBeGreaterThanOrEqual(300);
      expect(rejectedAt).toBeLessThan(1000);
    });

    it("starts no arrival that was waiting for a virtual user once an iteration has failed", async () => {
      let started = 0;
      await expect(
        settle(
          countedOpen({
            clock,
            stages,
            maxVus: 1,
            maxQueued: 5,
            pick: () => "Order a drink",
            iterate: async () => {
              started += 1;
              await clock.sleep(250);
              throw new Error("the till is closed");
            },
            onIteration: () => undefined,
          })
        )
      ).rejects.toThrow("the till is closed");
      // Two more arrived while the first ran, and waited for its user: neither starts.
      expect(started).toBe(1);
    });

    it("rejects with what onIteration threw, once those running have ended", async () => {
      let started = 0;
      let ended = 0;
      await expect(
        settle(
          countedOpen({
            clock,
            stages,
            maxVus: 2,
            pick: () => "Order a drink",
            iterate: async () => {
              started += 1;
              // The first, at 0, serves for 300 ms; the second, at 100 ms, ends first, and its sample is refused.
              await clock.sleep(started === 1 ? 300 : 50);
            },
            onIteration: () => {
              ended += 1;
              if (ended === 1) throw new Error("the sample was refused");
            },
          })
        )
      ).rejects.toThrow("the sample was refused");
      expect(started).toBe(2);
      expect(ended).toBe(2);
    });
  });

  describe("an open model's end", () => {
    it("is the end of its stages, though its last arrival ended long before", async () => {
      // One arrival a second for a second: one arrival, at 0, that ends at once.
      let endedAt: number | undefined;
      const summary = await settle(
        countedOpen({
          clock,
          stages: [{ durationMs: 1000, from: 1, to: 1 }],
          maxVus: 1,
          pick: () => "Order a drink",
          iterate: () => undefined,
          onIteration: () => undefined,
        }).then((ran) => {
          endedAt = clock.now();
          return ran;
        })
      );
      expect(summary).toEqual({ arrived: 1, dropped: 0 });
      expect(endedAt).toBeGreaterThanOrEqual(1000);
    });

    it("is the end of all its stages, for this driver's share of them as for the whole", async () => {
      let endedAt: number | undefined;
      await settle(
        countedOpen({
          clock,
          stages: [
            { durationMs: 500, from: 2, to: 2 },
            { durationMs: 700, from: 0, to: 0 },
          ],
          share: { of: 2, index: 1 },
          maxVus: 1,
          pick: () => "Order a drink",
          iterate: () => undefined,
          onIteration: () => undefined,
        }).then(() => {
          endedAt = clock.now();
        })
      );
      expect(endedAt).toBeGreaterThanOrEqual(1200);
    });

    it("is the stop, when the load is stopped before its stages are over", async () => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 250);
      let endedAt: number | undefined;
      await settle(
        countedOpen({
          clock,
          stages: [{ durationMs: 1000, from: 1, to: 1 }],
          maxVus: 1,
          signal: controller.signal,
          pick: () => "Order a drink",
          iterate: () => undefined,
          onIteration: () => undefined,
        }).then(() => {
          endedAt = clock.now();
        })
      );
      expect(endedAt).toBeGreaterThanOrEqual(250);
      expect(endedAt).toBeLessThan(300);
    });
  });

  describe("closed model", () => {
    it("runs each virtual user's iterations one after another", async () => {
      const done: CompletedIteration<string>[] = [];
      await settle(
        countedClosed({
          clock,
          vus: 3,
          iterations: 4,
          pick: () => "Order a drink",
          iterate: sleepFor(10),
          onIteration: (iteration) => void done.push(iteration),
        })
      );
      expect(done).toHaveLength(12);
      for (const vu of [1, 2, 3]) {
        const own = done.filter((iteration) => iteration.vu === vu);
        expect(own).toHaveLength(4);
        own.slice(1).forEach((iteration, index) => {
          expect(iteration.startedAt).toBeGreaterThanOrEqual((own[index] as CompletedIteration<string>).endedAt);
        });
      }
      // Unpaced, an iteration is due when the one before it ends: its latency is its service time.
      expect(done.every((iteration) => iteration.latencyMs === iteration.serviceMs)).toBe(true);
      expect(done[0]?.serviceMs).toBe(10);
    });

    it("stops starting iterations once its duration is over", async () => {
      const done: CompletedIteration<string>[] = [];
      await settle(
        countedClosed({ clock, vus: 2, durationMs: 100, pick: () => "s", iterate: sleepFor(30), onIteration: (i) => void done.push(i) })
      );
      // Each VU starts at 0, 30, 60 and 90 ms: four iterations each, the last ending at 120 ms.
      expect(done).toHaveLength(8);
    });

    it("with pacing, times an iteration that starts late from when it was due", async () => {
      const done: CompletedIteration<string>[] = [];
      await settle(
        countedClosed({
          clock,
          vus: 1,
          iterations: 3,
          pacingMs: 100,
          pick: () => "s",
          iterate: sleepFor(150),
          onIteration: (i) => void done.push(i),
        })
      );
      // Due at 0, 100 and 200; started at 0, 150 and 300 because each takes 150 ms.
      expect(done.map((i) => i.dueAt)).toEqual([0, 100, 200]);
      expect(done.map((i) => i.startedAt)).toEqual([0, 150, 300]);
      expect(done.map((i) => i.latencyMs)).toEqual([150, 200, 250]);
      expect(done.map((i) => i.serviceMs)).toEqual([150, 150, 150]);
      // 50 ms behind is within the jitter a start is allowed; 100 ms behind is a late start.
      expect(done.map((i) => i.late)).toEqual([false, false, true]);
    });

    it("with pacing, waits for the next slot when an iteration is quick", async () => {
      const done: CompletedIteration<string>[] = [];
      await settle(
        countedClosed({ clock, vus: 1, iterations: 3, pacingMs: 100, pick: () => "s", iterate: sleepFor(20), onIteration: (i) => void done.push(i) })
      );
      expect(done.map((i) => i.startedAt)).toEqual([0, 100, 200]);
      expect(done.every((i) => !i.late)).toBe(true);
    });
  });

  describe("a paced closed user still behind when the duration ends", () => {
    /** One user with a slot every 100 ms for 500 ms (0 to 400), and what became of them. */
    const load = async (iterationMs: number, more: { iterations?: number; signal?: AbortSignal } = {}) => {
      const ran: number[] = [];
      const dropped: number[] = [];
      const started = clock.now();
      const summary = await settle(
        countedClosed({
          clock,
          vus: 1,
          durationMs: 500,
          pacingMs: 100,
          ...more,
          pick: () => "s",
          iterate: sleepFor(iterationMs),
          onIteration: (i) => void ran.push(i.dueAt),
          onDrop: (due) => void dropped.push(due - started),
        })
      );
      return { ran, dropped, summary };
    };

    it("drops each due slot it never ran", async () => {
      // Slot 100 starts late, at 250, and ends as the duration does: 200, 300 and 400 were due and never ran.
      expect(await load(250)).toEqual({ ran: [0, 100], dropped: [200, 300, 400], summary: { arrived: 5, dropped: 3 } });
    });

    it("drops nothing when it keeps up, and no slot past its iterations", async () => {
      expect(await load(20)).toEqual({ ran: [0, 100, 200, 300, 400], dropped: [], summary: { arrived: 5, dropped: 0 } });
      expect(await load(250, { iterations: 3 })).toEqual({ ran: [0, 100], dropped: [200], summary: { arrived: 3, dropped: 1 } });
    });

    it("drops nothing when the load is stopped", async () => {
      const stop = new AbortController();
      setTimeout(() => stop.abort(), 200);
      expect(await load(250, { signal: stop.signal })).toEqual({ ran: [0], dropped: [], summary: { arrived: 1, dropped: 0 } });
    });

    it("runs a slot it was waiting for, however late the timer wakes it", async () => {
      const oversleeping: DriverClock = { now: clock.now, sleep: (ms) => clock.sleep(ms + 5) };
      const ran: number[] = [];
      const summary = await settle(
        countedClosed({ clock: oversleeping, vus: 1, durationMs: 402, pacingMs: 100, pick: () => "s", iterate: () => undefined, onIteration: (i) => void ran.push(i.dueAt) })
      );
      expect({ ran, summary }).toEqual({ ran: [0, 100, 200, 300, 400], summary: { arrived: 5, dropped: 0 } });
    });
  });

  describe("stopping", () => {
    it("a closed load starts no iteration once its signal is cancelled, and lets the running ones end", async () => {
      const stop = new AbortController();
      const done: CompletedIteration<string>[] = [];
      await settle(
        countedClosed({
          clock,
          vus: 2,
          iterations: 10,
          signal: stop.signal,
          pick: () => "Order a drink",
          iterate: async () => {
            await clock.sleep(10);
            if (done.length === 2) stop.abort();
          },
          onIteration: (iteration) => void done.push(iteration),
        })
      );
      // Two users ran one each; the third iteration ran on and was cancelled; the fourth, already running, ended.
      expect(done).toHaveLength(4);
    });

    it("an open load takes no arrival once its signal is cancelled", async () => {
      const stop = new AbortController();
      const done: CompletedIteration<string>[] = [];
      const summary = await settle(
        countedOpen({
          clock,
          stages: [{ durationMs: 1000, from: 10, to: 10 }],
          maxVus: 5,
          signal: stop.signal,
          pick: () => "Order a drink",
          iterate: () => {
            if (done.length === 2) stop.abort();
          },
          onIteration: (iteration) => void done.push(iteration),
        })
      );
      expect(summary.arrived).toBe(3);
      expect(done).toHaveLength(3);
    });
  });

  describe("open model", () => {
    it("sends only its turn of the arrivals when the load is shared", async () => {
      const started: number[] = [];
      const summary = await settle(
        countedOpen({
          clock,
          stages: [{ durationMs: 1000, from: 10, to: 10 }],
          share: { of: 3, index: 1 },
          maxVus: 5,
          pick: () => "Order a drink",
          iterate: () => void started.push(clock.now()),
          onIteration: () => undefined,
        })
      );
      // Ten arrivals a second, at 0, 100, 200 ms and on: this driver's are the second, the fifth and the eighth.
      expect(summary.arrived).toBe(3);
      expect(started).toEqual([100, 400, 700]);
    });

    it("starts iterations as they arrive, on as many virtual users as are free", async () => {
      const done: CompletedIteration<string>[] = [];
      const summary = await settle(
        countedOpen({
          clock,
          stages: [{ durationMs: 1000, from: 10, to: 10 }],
          maxVus: 5,
          pick: () => "s",
          iterate: sleepFor(50),
          onIteration: (i) => void done.push(i),
        })
      );
      expect(summary).toEqual({ arrived: 10, dropped: 0 });
      expect(done.map((i) => i.dueAt)).toEqual([0, 100, 200, 300, 400, 500, 600, 700, 800, 900]);
      expect(done.every((i) => i.latencyMs === 50 && !i.late)).toBe(true);
    });

    it("counts a queued arrival's wait in its latency: no coordinated omission", async () => {
      const done: CompletedIteration<string>[] = [];
      await settle(
        countedOpen({
          clock,
          // Every 100 ms, on one VU, each taking 150 ms: the queue grows by 50 ms an arrival.
          stages: [{ durationMs: 400, from: 10, to: 10 }],
          maxVus: 1,
          maxQueued: 10,
          pick: () => "s",
          iterate: sleepFor(150),
          onIteration: (i) => void done.push(i),
        })
      );
      expect(done.map((i) => i.serviceMs)).toEqual([150, 150, 150, 150]);
      expect(done.map((i) => i.latencyMs)).toEqual([150, 200, 250, 300]);
      // Waiting 50 ms for the user is within a start's jitter; 100 and 150 ms are late starts.
      expect(done.map((i) => i.late)).toEqual([false, false, true, true]);
    });

    it("drops an arrival when the queue is full, and counts it", async () => {
      const done: CompletedIteration<string>[] = [];
      const summary = await settle(
        countedOpen({
          clock,
          stages: [{ durationMs: 1000, from: 10, to: 10 }],
          maxVus: 1,
          maxQueued: 1,
          pick: () => "s",
          iterate: sleepFor(1000),
          onIteration: (i) => void done.push(i),
        })
      );
      // The first runs, the second waits; eight arrive while both places are taken.
      expect(summary).toEqual({ arrived: 10, dropped: 8 });
      expect(done).toHaveLength(2);
    });

    it("hands the result of each iteration to the caller with its virtual user", async () => {
      const done: CompletedIteration<string>[] = [];
      await settle(
        countedOpen({
          clock,
          stages: [{ durationMs: 300, from: 10, to: 10 }],
          maxVus: 2,
          pick: () => "s",
          iterate: async (_scenario, vu) => {
            await clock.sleep(10);
            return vu === 1 ? "first" : "other";
          },
          onIteration: (i) => void done.push(i),
        })
      );
      expect(done.every((i) => i.vu >= 1 && i.vu <= 2)).toBe(true);
      expect(done.map((i) => i.result)).toContain("first");
    });
  });
});

describe("the weighted pick", () => {
  it("follows the weights, and picks the same sequence for the same seed", () => {
    const mix = [
      { item: "Read the menu", weight: 3 },
      { item: "Order a drink", weight: 1 },
    ];
    const first = createPicker(mix, 7);
    const sequence = Array.from({ length: 4000 }, () => first());
    const share = sequence.filter((item) => item === "Read the menu").length / sequence.length;
    expect(share).toBeGreaterThan(0.72);
    expect(share).toBeLessThan(0.78);
    const again = createPicker(mix, 7);
    expect(Array.from({ length: 4000 }, () => again())).toEqual(sequence);
    const other = createPicker(mix, 8);
    expect(Array.from({ length: 50 }, () => other())).not.toEqual(sequence.slice(0, 50));
  });

  it("refuses an empty mix or a weight that is not a positive number", () => {
    expect(() => createPicker([], 1)).toThrow(RangeError);
    expect(() => createPicker([{ item: "a", weight: 0 }], 1)).toThrow(RangeError);
    expect(() => createPicker([{ item: "a", weight: Number.NaN }], 1)).toThrow(RangeError);
  });
});
