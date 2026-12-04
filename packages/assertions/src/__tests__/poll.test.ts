import { describe, expect, it } from "vitest";

import { pollUntil, toMilliseconds } from "../poll";

describe("toMilliseconds", () => {
  it.each([
    [500, 500],
    ["500ms", 500],
    ["30s", 30_000],
    ["1.5s", 1500],
    ["2m", 120_000],
    ["1h", 3_600_000],
    [" 10 s ", 10_000],
    [{ duration: 2, unit: "s" as const }, 2000],
  ])("reads %j as %i ms", (input, expected) => {
    expect(toMilliseconds(input as never)).toBe(expected);
  });

  it.each(["30sec", "abc", "", "s30", "-5s", "10 seconds"])("rejects the string %j", (input) => {
    expect(() => toMilliseconds(input as never)).toThrow(/is not a duration/);
  });

  it("rejects negative and non-finite numbers, naming what was being read", () => {
    expect(() => toMilliseconds(-1, "the timeout")).toThrow(/the timeout must be a non-negative/);
    expect(() => toMilliseconds(Number.NaN)).toThrow(TypeError);
  });
});

describe("pollUntil", () => {
  it("returns the value of the attempt that passes, with the attempt count", async () => {
    const result = await pollUntil(
      ({ attempt }) => (attempt === 3 ? { done: true, value: "ready" } : { done: false }),
      { attempts: 5, interval: 1 }
    );
    expect(result).toMatchObject({ done: true, value: "ready", attempts: 3 });
  });

  it("stops at the attempt limit", async () => {
    const result = await pollUntil(() => ({ done: false }), { attempts: 2, interval: 1 });
    expect(result).toMatchObject({ done: false, reason: "attempts", attempts: 2 });
  });

  it("stops at the time limit, reading string durations", async () => {
    const result = await pollUntil(() => ({ done: false }), { timeout: "50ms", interval: "10ms" });
    expect(result).toMatchObject({ done: false, reason: "timeout" });
    expect(result.elapsedMs).toBeGreaterThanOrEqual(45);
    expect(result.attempts).toBeGreaterThan(1);
  });

  it("never sleeps past the deadline", async () => {
    const started = Date.now();
    const result = await pollUntil(() => ({ done: false }), { timeout: 60, interval: 10_000 });
    expect(result.done).toBe(false);
    // slept for what was left, made one last attempt right at the deadline, then stopped
    expect(Date.now() - started).toBeLessThan(500);
    // Timer granularity (Windows is ~15ms) can allow one more attempt, never a 10s sleep
    expect(result.attempts).toBeGreaterThanOrEqual(2);
    expect(result.attempts).toBeLessThanOrEqual(3);
  });

  it("asks an interval function for each wait, with the attempt that just ended", async () => {
    const asked: number[] = [];
    await pollUntil(() => ({ done: false }), {
      attempts: 3,
      interval: (attempt) => {
        asked.push(attempt);
        return 1;
      },
    });
    expect(asked).toEqual([1, 2]);
  });

  it("requires a timeout or an attempt limit, so that polling cannot run forever", async () => {
    await expect(pollUntil(() => ({ done: true, value: 1 }), {})).rejects.toThrow(
      /requires at least one of `timeout` or `attempts`/
    );
  });

  it("rejects an invalid budget with the error the caller chose", async () => {
    class BudgetError extends Error {}
    const options = { name: "my poll", invalid: (message: string) => new BudgetError(message) };
    const done = () => ({ done: true as const, value: 1 });
    await expect(pollUntil(done, { ...options, timeout: 0 })).rejects.toBeInstanceOf(BudgetError);
    await expect(pollUntil(done, { ...options, timeout: "soon" as never })).rejects.toThrow(
      /my poll `timeout` "soon" is not a duration/
    );
    await expect(pollUntil(done, { ...options, attempts: 1.5 })).rejects.toThrow(
      /my poll `attempts` must be an integer of at least 1/
    );
  });

  it("propagates an error thrown by an attempt", async () => {
    await expect(
      pollUntil(
        () => {
          throw new Error("boom");
        },
        { attempts: 3 }
      )
    ).rejects.toThrow("boom");
  });

  it("stops at once when the signal aborts, and wakes a long wait", async () => {
    const controller = new AbortController();
    const started = Date.now();
    const pending = pollUntil(() => ({ done: false }), {
      timeout: "30s",
      interval: "10s",
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 20);
    const result = await pending;
    expect(result).toMatchObject({ done: false, reason: "aborted", attempts: 1 });
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
