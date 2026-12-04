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
