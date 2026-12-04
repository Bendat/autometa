import { afterEach, describe, expect, it, vi } from "vitest";

// The real executor, imported from source on purpose (as in soft.step.test.ts): the detection
// hangs off the executor's step scope, found through a key on globalThis.
import { runInStepScope } from "../../../executor/src/step-scope";
import {
  EnsureAggregateError,
  EnsureError,
  EventuallyError,
  UnawaitedAssertionError,
  ensure,
} from "../index";

const resolved = <T>(value: T) => Promise.resolve(value);
const later = <T>(value: T, ms = 5) => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));

async function failureOf(run: () => unknown): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("expected the step to fail");
}

/** The line of the code that called this function. */
function lineOfCaller(): number {
  const frame = new Error("here").stack?.split("\n")[2] ?? "";
  return Number(/:(\d+):\d+\)?$/.exec(frame)?.[1]);
}

const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => unhandled.push(reason);
process.on("unhandledRejection", onUnhandled);
afterEach(() => {
  unhandled.length = 0;
});

describe("a forgotten await", () => {
  describe("is caught when the step ends", () => {
    it.each([
      ["resolves", () => ensure(resolved(1)).resolves.toBe(1)],
      ["rejects", () => ensure(Promise.reject(new Error("x"))).rejects.toThrow("x")],
      ["eventually", () => ensure.eventually(() => 1, { timeout: "1s", interval: "1ms" }).toBe(1)],
      ["soft resolves", () => ensure.soft(resolved(1)).resolves.toBe(1)],
      ["soft eventually", () => ensure.soft.eventually(() => 1, { timeout: "1s" }).toBe(1)],
    ])("%s, as a step failure that names the matcher, the code and the call site", async (name, start) => {
      const error = await failureOf(() =>
        runInStepScope(() => {
          start();
        })
      );
      expect(error).toBeInstanceOf(UnawaitedAssertionError);
      const unawaited = error as UnawaitedAssertionError;
      expect(unawaited.code).toBe("AM5001");
      expect(unawaited.unawaited).toHaveLength(1);
      expect(unawaited.unawaited[0]?.matcher).toMatch(/^(resolves|rejects|eventually)\.to/);
      // the call site is this file, at a real line, not a frame inside the package
      expect(unawaited.unawaited[0]?.location).toMatch(/unawaited\.test\.ts:\d+$/);
      expect(unawaited.message).toMatch(
        /^AM5001: un-awaited assertion '(resolves|rejects|eventually)\.[A-Za-z]+' at \S*unawaited\.test\.ts:\d+/
      );
      expect(unawaited.message).toContain("add `await` before it");
      expect(name).toBeTruthy();
    });

    it("names the line of the call, not of the step", async () => {
      let line = 0;
      const error = await failureOf(() =>
        runInStepScope(() => {
          line = lineOfCaller();
          ensure(resolved("x")).resolves.toBe("x");
        })
      );
      const location = (error as UnawaitedAssertionError).unawaited[0]?.location ?? "";
      expect(Number(location.split(":").pop())).toBe(line + 1);
    });

    it("also when the handler is async and awaits something else", async () => {
      const error = await failureOf(() =>
        runInStepScope(async () => {
          ensure(resolved(1)).resolves.toBe(1);
          await later(undefined);
        })
      );
      expect(error).toBeInstanceOf(UnawaitedAssertionError);
    });

    it("lists every one that was forgotten, in order", async () => {
      const error = (await failureOf(() =>
        runInStepScope(async () => {
          ensure(resolved(1)).resolves.toBe(1);
          await ensure(resolved(2)).resolves.toBe(2);
          ensure.eventually(() => 3, { timeout: "1s" }).toBe(3);
        })
      )) as UnawaitedAssertionError;
      expect(error.unawaited.map((entry) => entry.matcher)).toEqual([
        "resolves.toBe",
        "eventually.toBe",
      ]);
      expect(error.message).toMatch(/^AM5001: 2 un-awaited assertions\n {2}1\) 'resolves\.toBe' at /);
      expect(error.message).toContain("2) 'eventually.toBe' at ");
    });

    it("says when the forgotten assertion had already failed, so it is not mistaken for a pass", async () => {
      const error = (await failureOf(() =>
        runInStepScope(async () => {
          ensure(resolved(1)).resolves.toBe(2);
          await later(undefined, 20);
        })
      )) as UnawaitedAssertionError;
      expect(error.unawaited[0]?.state).toBe("failed");
      expect(error.message).toContain("it had already failed: ");
    });

    it("says when it had already passed, or had not finished", async () => {
      const passed = (await failureOf(() =>
        runInStepScope(async () => {
          ensure(resolved(1)).resolves.toBe(1);
          await later(undefined, 20);
        })
      )) as UnawaitedAssertionError;
      expect(passed.message).toContain("it had already passed, but nothing was waiting for the result");

      const pending = (await failureOf(() =>
        runInStepScope(() => {
          ensure(later(1, 200)).resolves.toBe(1);
        })
      )) as UnawaitedAssertionError;
      expect(pending.message).toContain("it had not finished when the step ended");
    });

    it("keeps the error the step failed with as the cause, and names it", async () => {
      const error = (await failureOf(() =>
        runInStepScope(() => {
          ensure(resolved(1)).resolves.toBe(1);
          throw new Error("the step's own failure");
        })
      )) as UnawaitedAssertionError;
      expect(error).toBeInstanceOf(UnawaitedAssertionError);
      expect((error.cause as Error).message).toBe("the step's own failure");
      expect(error.message).toContain("The step also failed with Error: the step's own failure");
    });

    it("does not turn a forgotten rejection into an unhandled rejection", async () => {
      await failureOf(() =>
        runInStepScope(() => {
          ensure(Promise.reject(new Error("quiet"))).resolves.toBe(1);
          ensure(resolved(1)).resolves.toBe(2);
        })
      );
      await later(undefined, 30);
      expect(unhandled).toEqual([]);
    });

    it("stops an eventually that is still polling when the step ends", async () => {
      let calls = 0;
      await failureOf(() =>
        runInStepScope(() => {
          ensure.eventually(() => ++calls, { timeout: "10s", interval: "5ms" }).toBe(-1);
        })
      );
      const atEnd = calls;
      await later(undefined, 60);
      expect(calls).toBeLessThanOrEqual(atEnd + 1);
      expect(unhandled).toEqual([]);
    });
  });

  describe("is never raised for one that was awaited", () => {
    it("with await, for each async matcher", async () => {
      await runInStepScope(async () => {
        await ensure(resolved(1)).resolves.toBe(1);
        await ensure(Promise.reject(new Error("x"))).rejects.toThrow("x");
        await ensure.eventually(() => 1, { timeout: "1s" }).toBe(1);
        await ensure.soft(resolved(1)).resolves.toBe(1);
        await ensure.soft.eventually(() => 1, { timeout: "1s" }).toBe(1);
      });
    });

    it("when it is returned from the step", async () => {
      await runInStepScope(() => ensure(resolved(1)).resolves.toBe(1));
      await runInStepScope(() => ensure.eventually(() => 1, { timeout: "1s" }).toBe(1));
    });

    it("when it is taken with then, catch, finally, Promise.all or Promise.race", async () => {
      await runInStepScope(async () => {
        const check = (value: number) => ensure(resolved(value)).resolves.toBe(value);
        await check(1).then(() => undefined);
        await check(2).catch(() => undefined);
        await check(3).finally(() => undefined);
        await Promise.all([check(4), check(5)]);
        await Promise.race([check(6), later(undefined, 50)]);
        await Promise.allSettled([check(7)]);
      });
    });

    it("when it is held in a variable and awaited later in the step", async () => {
      await runInStepScope(async () => {
        const pending = ensure(resolved(1)).resolves.toBe(1);
        await later(undefined);
        await pending;
      });
    });

    it("when it fails and the failure is handled: a rejection is not a forgotten await", async () => {
      const handled: unknown[] = [];
      await runInStepScope(async () => {
        try {
          await ensure(resolved(1)).resolves.toBe(2);
        } catch (error) {
          handled.push(error);
        }
        await ensure(resolved(1))
          .resolves.toBe(3)
          .catch((error: unknown) => handled.push(error));
        await expect(ensure(resolved(1)).resolves.toBe(4)).rejects.toBeInstanceOf(EnsureError);
      });
      expect(handled).toHaveLength(2);
      expect(handled.every((error) => error instanceof EnsureError)).toBe(true);
    });

    it("when it is awaited after a later rejection was handled", async () => {
      await runInStepScope(async () => {
        const first = ensure(resolved(1)).resolves.toBe(2);
        const second = ensure(resolved(1)).resolves.toBe(1);
        await first.catch(() => undefined);
        await second;
      });
    });

    it("when a failed eventually is awaited and its error handled", async () => {
      await runInStepScope(async () => {
        const error = await ensure
          .eventually(() => 1, { attempts: 1 })
          .toBe(2)
          .catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(EventuallyError);
      });
    });
  });

  describe("inside other scopes", () => {
    it("is caught inside an awaited ensure.all block, and a properly awaited one is not", async () => {
      await runInStepScope(async () => {
        await ensure.all(async () => {
          await ensure(resolved(1)).resolves.toBe(1);
        });
      });

      const error = await failureOf(() =>
        runInStepScope(async () => {
          await ensure.all(async () => {
            await ensure(resolved(1)).resolves.toBe(1);
            ensure(resolved(2)).resolves.toBe(2);
          });
        })
      );
      expect(error).toBeInstanceOf(UnawaitedAssertionError);
      expect((error as UnawaitedAssertionError).unawaited).toHaveLength(1);
    });

    it("is caught in a producer that forgot to await its own assertion", async () => {
      const error = await failureOf(() =>
        runInStepScope(async () => {
          await ensure
            .eventually(
              () => {
                ensure(resolved(1)).resolves.toBe(1);
                return 1;
              },
              { timeout: "1s", interval: "1ms" }
            )
            .toBe(1);
        })
      );
      expect(error).toBeInstanceOf(UnawaitedAssertionError);
      expect((error as UnawaitedAssertionError).unawaited[0]?.matcher).toBe("resolves.toBe");
    });

    it("with soft failures also collected, the step fails either way, with the soft failures reported", async () => {
      const error = await failureOf(() =>
        runInStepScope(() => {
          ensure.soft(1).toBe(2);
          ensure(resolved(1)).resolves.toBe(1);
        })
      );
      // The soft finalizer registered first, so its error is the step's.
      expect(error).toBeInstanceOf(EnsureAggregateError);
    });

    it("keeps a step's own scope: a forgotten await in one step does not fail the next", async () => {
      const first = await failureOf(() =>
        runInStepScope(() => {
          ensure(resolved(1)).resolves.toBe(1);
        })
      );
      expect(first).toBeInstanceOf(UnawaitedAssertionError);
      await runInStepScope(async () => {
        await ensure(resolved(1)).resolves.toBe(1);
      });
    });

    it("keeps concurrent steps apart", async () => {
      const [forgetful, careful] = await Promise.allSettled([
        runInStepScope(async () => {
          await later(undefined, 5);
          ensure(resolved(1)).resolves.toBe(1);
        }),
        runInStepScope(async () => {
          await later(undefined, 2);
          await ensure(resolved(1)).resolves.toBe(1);
        }),
      ]);
      expect(forgetful.status).toBe("rejected");
      expect(careful.status).toBe("fulfilled");
    });
  });

  describe("outside a step there is no detection", () => {
    it("returns the matcher's own promise, and a forgotten await passes silently", async () => {
      const spy = vi.fn();
      // no step scope: nothing to hang the check on
      const promise = ensure(resolved(1)).resolves.toBe(1);
      expect(promise).toBeInstanceOf(Promise);
      expect(Object.getPrototypeOf(promise)).toBe(Promise.prototype);
      await promise;
      spy();
      expect(spy).toHaveBeenCalled();
    });

    it("still fails when awaited", async () => {
      await expect(ensure(resolved(1)).resolves.toBe(2)).rejects.toBeInstanceOf(EnsureError);
    });
  });
});
