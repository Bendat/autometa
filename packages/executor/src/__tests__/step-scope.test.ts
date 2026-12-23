import { AsyncLocalStorage } from "node:async_hooks";

import { describe, expect, it, vi } from "vitest";
import { sharedState } from "@autometa/errors";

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

  it("is visible as the shared state other packages read by name", async () => {
    const storage = sharedState<{ getStore(): unknown }>("@autometa/executor/step-scope", 2, "@autometa/test").read();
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
          const until = Date.now() + 300;
          while (Date.now() < until) {
            // busy-wait: synchronous work cannot be interrupted
          }
          await new Promise((resolve) => setTimeout(resolve, 1000));
        },
        { milliseconds: 300, createError: timeoutError }
      )
    ).rejects.toThrow("step timed out");
    // A timer started before the sync part is due at 300ms and fires as soon as the busy-wait ends
    // (about 300ms). One that only started after it would fire at about 600ms (300ms sync + 300ms).
    // The bound sits between the two with 180ms of room for Windows' coarse timers (about 15.6ms a
    // tick) and a busy CI runner, which once went 73ms over a tighter version of this test.
    expect(Date.now() - startedAt).toBeLessThan(480);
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

describe("mapStepError", () => {
  const mask = (error: unknown): unknown => {
    if (error instanceof Error) {
      error.message = error.message.replace("secret", "‹KEY›");
    }
    return error;
  };

  it("maps the error the handler fails with, and returns the mapper's result", async () => {
    const failure = new Error("a secret");
    await expect(
      runInStepScope(async () => {
        tryGetStepScope()?.mapStepError(mask);
        throw failure;
      })
    ).rejects.toBe(failure);
    expect(failure.message).toBe("a ‹KEY›");
    await expect(
      runInStepScope(async () => {
        tryGetStepScope()?.mapStepError(() => "replaced");
        throw new Error("x");
      })
    ).rejects.toBe("replaced");
  });

  it("maps the error a finalizer makes after the handler returned, which no wrapper of the handler can see", async () => {
    const made = new Error("collected a secret");
    await expect(
      runInStepScope(async () => {
        const scope = tryGetStepScope();
        scope?.mapStepError(mask);
        scope?.onStepEnd(() => made);
      })
    ).rejects.toBe(made);
    expect(made.message).toBe("collected a ‹KEY›");
  });

  it("maps a finalizer that throws, and the error of a step that timed out, cause included", async () => {
    const thrown = new Error("thrown secret");
    await expect(
      runInStepScope(async () => {
        const scope = tryGetStepScope();
        scope?.mapStepError(mask);
        scope?.onStepEnd(() => {
          throw thrown;
        });
      })
    ).rejects.toBe(thrown);
    expect(thrown.message).toBe("thrown ‹KEY›");

    const timeout = new Error("timed out");
    const cause = new Error("finalizer secret");
    const seen: unknown[] = [];
    await expect(
      runInStepScope(
        async () => {
          const scope = tryGetStepScope();
          scope?.mapStepError((error) => {
            seen.push(error);
            mask((error as { cause?: unknown }).cause);
            return error;
          });
          scope?.onStepEnd(() => cause);
          await new Promise(() => undefined);
        },
        { milliseconds: 10, createError: () => timeout }
      )
    ).rejects.toBe(timeout);
    expect(seen).toEqual([timeout]);
    expect((timeout as { cause?: unknown }).cause).toBe(cause);
    expect(cause.message).toBe("finalizer ‹KEY›");
  });

  it("runs the mappers in the order they were registered", async () => {
    const order: string[] = [];
    await expect(
      runInStepScope(async () => {
        const scope = tryGetStepScope();
        scope?.mapStepError((error) => {
          order.push("first");
          return `${String(error)}+first`;
        });
        scope?.mapStepError((error) => {
          order.push("last");
          return `${String(error)}+last`;
        });
        throw "start";
      })
    ).rejects.toBe("start+first+last");
    expect(order).toEqual(["first", "last"]);
  });

  it("fails closed when a mapper throws: a replacement with the name and code, a fixed message, and nothing else of the original", async () => {
    class TillError extends Error {
      readonly code = "AM9001";
      constructor(message: string) {
        super(message);
        this.name = "TillError";
        (this as { cause?: unknown }).cause = new Error("a secret cause");
        (this as { detail?: string }).detail = "a secret field";
      }
    }
    const later = vi.fn((error: unknown) => error);
    const error = await runInStepScope(async () => {
      const scope = tryGetStepScope();
      scope?.mapStepError(() => {
        throw new Error("the mapper failed");
      });
      scope?.mapStepError(later);
      throw new TillError("a secret message");
    }).then(
      () => undefined,
      (caught: unknown) => caught as Error & { code?: string; detail?: string },
    );
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(TillError);
    expect(error?.name).toBe("TillError");
    expect(error?.code).toBe("AM9001");
    expect(error?.message).toBe("The step failed, and its error could not be prepared for reporting.");
    expect((error as { cause?: unknown }).cause).toBeUndefined();
    expect(error?.detail).toBeUndefined();
    const everything = [error?.message, error?.stack, JSON.stringify(Object.getOwnPropertyNames(error))].join("\n");
    expect(everything).not.toContain("secret");
    // The mappers after the one that failed do not see the original.
    expect(later).not.toHaveBeenCalled();
  });

  it("fails closed for a step that timed out, and for an error a finalizer made", async () => {
    const timeout = Object.assign(new Error("timed out with a secret"), { code: "AM4001" });
    const afterTimeout = await runInStepScope(
      async () => {
        tryGetStepScope()?.mapStepError(() => {
          throw new Error("no");
        });
        await new Promise(() => undefined);
      },
      { milliseconds: 10, createError: () => timeout }
    ).catch((caught: unknown) => caught as Error & { code?: string });
    expect(afterTimeout).not.toBe(timeout);
    expect(afterTimeout.code).toBe("AM4001");
    expect(afterTimeout.message).not.toContain("secret");

    const afterFinalizer = await runInStepScope(async () => {
      const scope = tryGetStepScope();
      scope?.mapStepError(() => {
        throw new Error("no");
      });
      scope?.onStepEnd(() => new TypeError("finalizer secret"));
    }).catch((caught: unknown) => caught as Error);
    expect(afterFinalizer.name).toBe("TypeError");
    expect(afterFinalizer.message).not.toContain("secret");
  });

  it("still gives a replacement when reading the original's name or code throws, and for a thrown value that is not an error", async () => {
    const hostile = new Proxy(new Error("hostile secret"), {
      get: (target, key) => {
        if (key === "name" || key === "code") {
          throw new Error("no name for you");
        }
        return Reflect.get(target, key);
      },
    });
    const error = await runInStepScope(async () => {
      tryGetStepScope()?.mapStepError(() => {
        throw new Error("no");
      });
      throw hostile;
    }).catch((caught: unknown) => caught as Error & { code?: string });
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBe(hostile);
    expect(error.name).toBe("Error");
    expect(error.code).toBeUndefined();
    expect(error.message).toBe("The step failed, and its error could not be prepared for reporting.");

    const fromString = await runInStepScope(async () => {
      tryGetStepScope()?.mapStepError(() => {
        throw new Error("no");
      });
      throw "a secret string";
    }).catch((caught: unknown) => caught as Error);
    expect(fromString).toBeInstanceOf(Error);
    expect(fromString.message).not.toContain("secret");
  });

  it("does not run for a step that succeeds", async () => {
    const mapper = vi.fn((error: unknown) => error);
    await expect(
      runInStepScope(async () => {
        tryGetStepScope()?.mapStepError(mapper);
        return "fine";
      })
    ).resolves.toBe("fine");
    expect(mapper).not.toHaveBeenCalled();
  });
});

/**
 * Version 2: a scope is now installed around hooks too, and says which it is (`kind`) and whether it is over (`ended`).
 * A reader of version 1 would take a hook's scope for a step's and collect `ensure.soft` failures there instead of
 * throwing, so copies of the two versions refuse each other.
 */
describe("the step scope of another version", () => {
  const TABLE = Symbol.for("@autometa/seams");
  type Table = Map<string, { version: number; owner: string; value: unknown }>;
  const NAME = "@autometa/executor/step-scope";
  const table = () => (globalThis as unknown as Record<symbol, Table>)[TABLE] as Table;

  it("is refused to a reader of version 1, such as an older copy of the assertions", () => {
    let thrown: unknown;
    try {
      sharedState(NAME, 1, "@autometa/assertions").read();
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toMatchObject({ code: "AM1021", exitCode: 3 });
    expect((thrown as Error).message).toContain(NAME);
    expect((thrown as Error).message).toContain("keeps version 2");
    expect((thrown as Error).message).toContain("@autometa/assertions expects version 1");
    expect(table().get(NAME)?.version).toBe(2);
  });

  it("is refused to this copy when an older copy of the executor keeps it", async () => {
    const kept = table().get(NAME);
    table().set(NAME, { version: 1, owner: "@autometa/executor", value: new AsyncLocalStorage<unknown>() });
    vi.resetModules();
    try {
      const refused = await import("../step-scope").then(
        () => undefined,
        (error: unknown) => error as { code?: string; message?: string }
      );
      expect(refused?.code).toBe("AM1021");
      expect(refused?.message).toContain("keeps version 1");
      expect(refused?.message).toContain("expects version 2");
    } finally {
      if (kept) {
        table().set(NAME, kept);
      }
      vi.resetModules();
    }
  });
});
