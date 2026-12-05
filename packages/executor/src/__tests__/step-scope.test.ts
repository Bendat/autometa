import { describe, expect, it, vi } from "vitest";

import { runInStepScope, tryGetStepScope } from "../step-scope";

describe("runInStepScope", () => {
  it("has no scope outside a step and one inside, including after awaits", async () => {
    expect(tryGetStepScope()).toBeUndefined();
    let inside: unknown;
    let afterAwait: unknown;
    await runInStepScope(async () => {
      inside = tryGetStepScope();
      await new Promise((resolve) => setTimeout(resolve, 1));
      afterAwait = tryGetStepScope();
    });
    expect(inside).toBeDefined();
    expect(afterAwait).toBe(inside);
    expect(tryGetStepScope()).toBeUndefined();
  });

  it("gives every step its own scope", async () => {
    const scopes = new Set<unknown>();
    await Promise.all([
      runInStepScope(async () => {
        scopes.add(tryGetStepScope());
      }),
      runInStepScope(async () => {
        await Promise.resolve();
        scopes.add(tryGetStepScope());
      }),
    ]);
    expect(scopes.size).toBe(2);
  });

  it("returns the handler's value (sync or async) and runs nothing when no finalizer is registered", async () => {
    await expect(runInStepScope(() => 42)).resolves.toBe(42);
    await expect(runInStepScope(async () => "later")).resolves.toBe("later");
  });

  it("rethrows the handler's error as is when no finalizer replaces it", async () => {
    const failure = new Error("boom");
    await expect(
      runInStepScope(() => {
        throw failure;
      })
    ).rejects.toBe(failure);
    await expect(runInStepScope(() => Promise.reject(failure))).rejects.toBe(failure);
  });

  it("runs finalizers in registration order after the handler, with the outcome", async () => {
    const order: string[] = [];
    const outcomes: unknown[] = [];
    await runInStepScope(async () => {
      tryGetStepScope()?.onStepEnd((outcome) => {
        order.push("first");
        outcomes.push(outcome);
      });
      tryGetStepScope()?.onStepEnd(async () => {
        order.push("second");
      });
      order.push("handler");
    });
    expect(order).toEqual(["handler", "first", "second"]);
    expect(outcomes).toEqual([{ threw: false }]);
  });

  it("passes the handler's error to finalizers", async () => {
    const failure = new Error("boom");
    const finalizer = vi.fn();
    await expect(
      runInStepScope(() => {
        tryGetStepScope()?.onStepEnd(finalizer);
        throw failure;
      })
    ).rejects.toBe(failure);
    expect(finalizer).toHaveBeenCalledWith({ threw: true, error: failure });
  });

  it("fails the step with the error a finalizer returns, even though the handler passed", async () => {
    const reported = new Error("collected failures");
    await expect(
      runInStepScope(() => {
        tryGetStepScope()?.onStepEnd(() => reported);
        return "fine";
      })
    ).rejects.toBe(reported);
  });

  it("lets a finalizer replace the handler's error (it can include it)", async () => {
    const original = new Error("original");
    const replacement = new Error("replacement");
    await expect(
      runInStepScope(() => {
        tryGetStepScope()?.onStepEnd(() => replacement);
        throw original;
      })
    ).rejects.toBe(replacement);
  });

  it("keeps the first replacement, but still runs every finalizer", async () => {
    const first = new Error("first");
    const second = vi.fn(() => new Error("second"));
    await expect(
      runInStepScope(() => {
        tryGetStepScope()?.onStepEnd(() => first);
        tryGetStepScope()?.onStepEnd(second);
      })
    ).rejects.toBe(first);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("fails the step when a finalizer throws", async () => {
    const broken = new Error("finalizer broke");
    await expect(
      runInStepScope(() => {
        tryGetStepScope()?.onStepEnd(() => {
          throw broken;
        });
      })
    ).rejects.toBe(broken);
  });

  it("refuses new finalizers once the step has ended", async () => {
    let scope: ReturnType<typeof tryGetStepScope>;
    await runInStepScope(() => {
      scope = tryGetStepScope();
    });
    expect(() => scope?.onStepEnd(() => undefined)).toThrow(/already ended/);
  });

  it("is visible through the well-known global key", async () => {
    const storage = (globalThis as Record<string, unknown>)["__AUTOMETA_EXECUTOR_STEP_SCOPE__"] as
      | { getStore(): unknown }
      | undefined;
    expect(storage).toBeDefined();
    await runInStepScope(() => {
      expect(storage?.getStore()).toBe(tryGetStepScope());
    });
  });
});

describe("runInStepScope with a timeout", () => {
  const timeoutError = () => new Error("step timed out");

  it("runs finalizers when the step times out and fails with the timeout error", async () => {
    const aborted = new AbortController();
    const finalizer = vi.fn((outcome: { threw: boolean; error?: unknown }) => {
      aborted.abort();
      expect(outcome.threw).toBe(true);
      expect((outcome.error as Error).message).toBe("step timed out");
    });
    const failure = runInStepScope(
      () => {
        tryGetStepScope()?.onStepEnd(finalizer);
        return new Promise<void>(() => undefined);
      },
      { milliseconds: 10, createError: timeoutError }
    );
    await expect(failure).rejects.toThrow("step timed out");
    expect(finalizer).toHaveBeenCalledTimes(1);
    expect(aborted.signal.aborted).toBe(true);
  });

  it("keeps the timeout as the primary error and attaches a finalizer error as its cause", async () => {
    const collected = new Error("soft failures");
    const failure = await runInStepScope(
      () => {
        tryGetStepScope()?.onStepEnd(() => collected);
        return new Promise<void>(() => undefined);
      },
      { milliseconds: 10, createError: timeoutError }
    ).catch((error: unknown) => error as Error);
    expect(failure.message).toBe("step timed out");
    expect(failure.cause).toBe(collected);
  });

  it("never makes the cause chain circular when a finalizer wraps the timeout error", async () => {
    const failure = await runInStepScope(
      () => {
        tryGetStepScope()?.onStepEnd((outcome) =>
          Object.assign(new Error("2 soft failures: totals.chunks, status"), {
            cause: outcome.error,
          })
        );
        return new Promise<void>(() => undefined);
      },
      { milliseconds: 10, createError: timeoutError }
    ).catch((error: unknown) => error as Error);
    expect(failure.message).toBe("step timed out");
    expect((failure.cause as Error).message).toContain("2 soft failures");
    expect(() => JSON.stringify(failure)).not.toThrow();
  });

  it("counts synchronous work before the first await towards the timeout", async () => {
    const finalizer = vi.fn();
    const startedAt = Date.now();
    await expect(
      runInStepScope(
        async () => {
          tryGetStepScope()?.onStepEnd(finalizer);
          const until = Date.now() + 80;
          while (Date.now() < until) {
            // busy-wait: synchronous work cannot be interrupted
          }
          await new Promise((resolve) => setTimeout(resolve, 400));
        },
        { milliseconds: 120, createError: timeoutError }
      )
    ).rejects.toThrow("step timed out");
    // A timer started before the sync part fires at about 120ms. One that only started after it
    // would fire at about 200ms (80ms sync + 120ms). The bound sits between the two, with room for
    // Windows' coarse timers (about 15.6ms a tick) and a busy CI runner.
    expect(Date.now() - startedAt).toBeLessThan(185);
    expect(finalizer).toHaveBeenCalledTimes(1);
  });

  it("does not time out a handler that finishes in time, and clears the timer", async () => {
    await expect(
      runInStepScope(async () => "ok", { milliseconds: 50, createError: timeoutError })
    ).resolves.toBe("ok");
  });

  it("ignores a late rejection from the abandoned handler", async () => {
    await expect(
      runInStepScope(
        () =>
          new Promise<void>((_resolve, reject) => {
            setTimeout(() => reject(new Error("late")), 30);
          }),
        { milliseconds: 5, createError: timeoutError }
      )
    ).rejects.toThrow("step timed out");
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
});
