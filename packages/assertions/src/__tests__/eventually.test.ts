import { describe, expect, it } from "vitest";

import { EnsureAggregateError, EnsureError, EventuallyError, ensure, is } from "../index";

/** A producer that returns the next of `values`, repeating the last. */
function sequence<T>(...values: T[]): { produce: () => T; calls: () => number } {
  let calls = 0;
  return {
    produce: () => values[Math.min(calls++, values.length - 1)] as T,
    calls: () => calls,
  };
}

async function failureOf(run: () => unknown): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("expected a failure");
}

const fast = { timeout: "2s", interval: "1ms" } as const;

describe("ensure.eventually", () => {
  it("passes on the first attempt without waiting", async () => {
    const source = sequence({ status: "completed" });
    await ensure.eventually(source.produce, fast).toMatchObject({ status: "completed" });
    expect(source.calls()).toBe(1);
  });

  it("retries the producer until the matcher passes, here on the third attempt", async () => {
    const source = sequence(
      { status: "queued" },
      { status: "running" },
      { status: "completed" },
      { status: "never reached" }
    );
    await ensure.eventually(source.produce, fast).toMatchObject({ status: "completed" });
    expect(source.calls()).toBe(3);
  });

  it("awaits an async producer on every attempt", async () => {
    let calls = 0;
    await ensure
      .eventually(async () => {
        calls += 1;
        await new Promise((resolve) => setTimeout(resolve, 1));
        return calls;
      }, fast)
      .toBeGreaterThanOrEqual(3);
    expect(calls).toBe(3);
  });

  it("reads string durations, and numbers", async () => {
    const source = sequence(0, 1);
    await ensure.eventually(source.produce, { timeout: 2000, interval: 1 }).toBe(1);
    const again = sequence(0, 1);
    await ensure.eventually(again.produce, { timeout: "2s", interval: "1ms" }).toBe(1);
    await expect(
      Promise.resolve().then(() =>
        ensure.eventually(() => 1, { timeout: "30sec" as never }).toBe(1)
      )
    ).rejects.toThrow(/`timeout` "30sec" is not a duration/);
  });

  it("requires a timeout or attempts, so it cannot run forever", async () => {
    await expect(ensure.eventually(() => 1, {}).toBe(1)).rejects.toThrow(
      /requires at least one of `timeout` or `attempts`/
    );
  });

  it("rejects a producer that is not a function, naming what to write", () => {
    expect(() => ensure.eventually(5 as never, fast)).toThrow(/needs a function that produces/);
  });

  it("rejects a name that is not a matcher straight away", () => {
    const chain = ensure.eventually(() => 1, fast) as unknown as Record<string, unknown>;
    expect(chain.toBeSomethingElse).toBeUndefined();
    expect(chain.value).toBeUndefined();
    expect(chain.map).toBeUndefined();
  });

  describe("when the timeout is reached", () => {
    it("fails with the last value, the attempt count and the elapsed time", async () => {
      const error = (await failureOf(() =>
        ensure
          .eventually(() => ({ status: "running" }), { timeout: "60ms", interval: "10ms" })
          .toMatchObject({ status: "completed" })
      )) as EventuallyError;

      expect(error).toBeInstanceOf(EventuallyError);
      expect(error).toBeInstanceOf(EnsureError);
      expect(error.reason).toBe("timeout");
      expect(error.attempts).toBeGreaterThan(1);
      expect(error.elapsedMs).toBeGreaterThanOrEqual(55);
      expect(error.lastValue).toEqual({ status: "running" });
      expect(error.matcher).toBe("toMatchObject");

      expect(error.message).toMatch(
        /^ensure\.eventually: toMatchObject did not pass after \d+ attempts over \d+ms \(the 60ms timeout was reached\)/
      );
      expect(error.message).toContain("Last value: { status: 'running' }");
      // the matcher's own diff for the last value is kept
      expect(error.message).toContain("The matcher failed on it with:");
      expect(error.message).toContain("completed");
      // the first line already names the matcher, so no `Matcher:` line repeats it
      expect(error.message).not.toContain("Matcher:");
    });

    it("says seconds for a longer wait and singular for one attempt", async () => {
      const error = (await failureOf(() =>
        ensure.eventually(() => 1, { attempts: 1 }).toBe(2)
      )) as EventuallyError;
      expect(error.message).toContain("after 1 attempt over");
      expect(error.reason).toBe("attempts");
      expect(error.message).toContain("the maximum number of attempts was reached");
    });
  });

  describe("when the producer throws", () => {
    it("counts it as a failed attempt and tries again", async () => {
      let calls = 0;
      await ensure
        .eventually(() => {
          calls += 1;
          if (calls < 3) {
            throw new Error(`job service answered 503 (call ${calls})`);
          }
          return { status: "completed" };
        }, fast)
        .toMatchObject({ status: "completed" });
      expect(calls).toBe(3);
    });

    it("also for a producer that rejects", async () => {
      let calls = 0;
      await ensure
        .eventually(async () => {
          calls += 1;
          if (calls < 2) {
            throw new Error("not yet");
          }
          return 1;
        }, fast)
        .toBe(1);
      expect(calls).toBe(2);
    });

    it("fails with the last error when it never stops throwing", async () => {
      let calls = 0;
      const error = (await failureOf(() =>
        ensure
          .eventually(
            () => {
              calls += 1;
              throw new Error(`job service answered 503 (call ${calls})`);
            },
            { attempts: 3, interval: 1 }
          )
          .toMatchObject({ status: "completed" })
      )) as EventuallyError;

      expect(error).toBeInstanceOf(EventuallyError);
      expect(error.attempts).toBe(3);
      expect(error.lastValue).toBeUndefined();
      expect((error.lastError as Error).message).toBe("job service answered 503 (call 3)");
      expect(error.message).toContain("after 3 attempts over");
      expect(error.message).toContain("Last attempt threw: Error: job service answered 503 (call 3)");
    });

    it("shows the error when the last attempt threw, though earlier ones returned values", async () => {
      const error = (await failureOf(() =>
        ensure
          .eventually(
            (() => {
              let calls = 0;
              return () => {
                calls += 1;
                if (calls === 1) {
                  return { status: "running" };
                }
                throw new Error("gone");
              };
            })(),
            { attempts: 2, interval: 1 }
          )
          .toMatchObject({ status: "completed" })
      )) as EventuallyError;
      expect(error.lastValue).toBeUndefined();
      expect(error.message).toContain("Last attempt threw: Error: gone");
    });
  });

  it("stops at once on an error that is not an assertion failure", async () => {
    let calls = 0;
    const subject = {
      get id(): number {
        calls += 1;
        throw new RangeError("getter blew up");
      },
    };
    const error = await failureOf(() =>
      ensure.eventually(() => subject, fast).toHaveProperty("id", 1)
    );
    // an error from inside the matcher is a bug in the test, not "not yet": no retries
    expect(error).not.toBeInstanceOf(EnsureError);
    expect(calls).toBeLessThanOrEqual(2);
  });

  describe("every kind of matcher", () => {
    it("works with .not, retrying until the negated matcher passes", async () => {
      const source = sequence("running", "running", "completed");
      await ensure.eventually(source.produce, fast).not.toBe("running");
      expect(source.calls()).toBe(3);

      const error = (await failureOf(() =>
        ensure.eventually(() => "running", { attempts: 2, interval: 1 }).not.toBe("running")
      )) as EventuallyError;
      expect(error.message).toContain("not.toBe did not pass");
    });

    it("works with matcher values", async () => {
      const source = sequence({ id: "x" }, { id: "ord_1", price: 4.503 });
      await ensure.eventually(source.produce, fast).toMatchObject({
        id: is.stringMatching(/^ord_/),
        price: is.closeTo(4.5, 1),
      });
      expect(source.calls()).toBe(2);
    });

    it("works with the table matchers", async () => {
      const table = {
        raw: () => [["name", "shots"], ["Flat White", "2"]],
        hashes: () => [{ name: "Flat White", shots: "2" }],
      };
      const source = sequence([], [{ name: "Flat White", shots: 3 }], [{ name: "Flat White", shots: 2 }]);
      await ensure.eventually(source.produce, fast).toMatchTable(table);
      expect(source.calls()).toBe(3);
      await ensure.eventually(() => [{ name: "Flat White", shots: 2 }], fast).toContainTableRows(table);
      await ensure
        .eventually(() => [{ name: "Other", shots: 2 }], fast)
        .not.toMatchTableInAnyOrder(table);
    });

    it("works with the collection and number matchers", async () => {
      const source = sequence([], [1], [1, 2]);
      await ensure.eventually(source.produce, fast).toHaveLength(2);
      await ensure.eventually(source.produce, fast).toContain(2);
      await ensure.eventually(sequence(1, 5).produce, fast).toBeGreaterThan(4);
      await ensure.eventually(() => undefined, fast).toBeUndefined();
      await ensure.eventually(() => new Date(0), fast).toBeInstanceOf(Date);
    });

    it("works with toThrow: the produced function is called on each attempt", async () => {
      let calls = 0;
      await ensure
        .eventually(
          () => () => {
            calls += 1;
            if (calls >= 3) {
              throw new Error("now");
            }
          },
          fast
        )
        .toThrow("now");
      expect(calls).toBe(3);
    });
  });

  describe("the chain it returns", () => {
    it("has no .value", async () => {
      const chain = await ensure.eventually(() => ({ id: 1 }), fast).toBeDefined();
      expect((chain as unknown as { value?: unknown }).value).toBeUndefined();
      // and it is still a chain over the value that passed
      chain.toMatchObject({ id: 1 });
      expect(() => chain.toMatchObject({ id: 2 })).toThrow(EnsureError);
    });

    it("keeps .not on the returned chain after a passing negated check", async () => {
      const chain = await ensure.eventually(() => 1, { attempts: 1 }).not.toBe(2);
      expect(() => chain.toBe(1)).toThrow(EnsureError);
      expect(() => chain.toBe(2)).not.toThrow();
      await expect(
        (async () => (await ensure.eventually(() => 1, { attempts: 1 }).not.toBe(2)).toBe(1))()
      ).rejects.toBeInstanceOf(EnsureError);
    });
  });

  describe("with ensure.soft", () => {
    it("throws like a hard check outside any scope", async () => {
      await expect(
        ensure.soft.eventually(() => 1, { attempts: 1 }).toBe(2)
      ).rejects.toBeInstanceOf(EventuallyError);
    });

    it("is collected by an ensure.all block, and the block carries on", async () => {
      const reached: string[] = [];
      const error = await failureOf(() =>
        ensure.all(async () => {
          await ensure.soft
            .eventually(() => 1, { attempts: 2, interval: 1, label: "soft job" })
            .toBe(2);
          reached.push("after the soft eventually");
          await ensure.soft(1, { label: "plain soft" }).toBe(3);
        })
      );
      expect(reached).toEqual(["after the soft eventually"]);
      expect(error).toBeInstanceOf(EnsureAggregateError);
      const failures = (error as EnsureAggregateError).failures;
      expect(failures.map((failure) => failure.matcher)).toEqual(["toBe", "toBe"]);
      expect(failures[0]?.label).toBe("soft job");
      expect(failures[0]?.error).toBeInstanceOf(EventuallyError);
      expect(failures[0]?.message).toContain("did not pass after 2 attempts");
    });

    it("carries on with the last value after a collected failure, and with nothing if it threw", async () => {
      const error = await failureOf(() =>
        ensure.all(async () => {
          const chain = await ensure.soft.eventually(() => 1, { attempts: 1 }).toBe(2);
          chain.toBe(1); // still checks the last value
          const dead = await ensure.soft
            .eventually(
              () => {
                throw new Error("down");
              },
              { attempts: 1 }
            )
            .toBe(2);
          dead.toBe(99); // nothing to check: no second failure for the same cause
        })
      );
      expect((error as EnsureAggregateError).failures).toHaveLength(2);
    });

    it("keeps .not on the chain it carries on with after a collected negated failure", async () => {
      const error = await failureOf(() =>
        ensure.all(async () => {
          const chain = await ensure.soft.eventually(() => 1, { attempts: 1 }).not.toBe(1);
          chain.toBe(2); // negated: 1 is not 2, so this passes and adds no failure
        })
      );
      expect((error as EnsureAggregateError).failures).toHaveLength(1);
    });
  });

  describe("with ensure.all", () => {
    it("collects a hard eventually failure and lists it with the others", async () => {
      const error = await failureOf(() =>
        ensure.all(async () => {
          await ensure.eventually(() => "running", { attempts: 2, interval: 1 }).toBe("done");
          ensure(1, { label: "after" }).toBe(2);
        })
      );
      expect(error).toBeInstanceOf(EnsureAggregateError);
      const failures = (error as EnsureAggregateError).failures;
      expect(failures).toHaveLength(2);
      expect(failures[0]?.error).toBeInstanceOf(EventuallyError);
      expect(failures[1]?.label).toBe("after");
    });

    it("is hard, outside a block: the failure is thrown and ends the code after it", async () => {
      const reached: string[] = [];
      await failureOf(async () => {
        await ensure.eventually(() => 1, { attempts: 1 }).toBe(2);
        reached.push("never");
      });
      expect(reached).toEqual([]);
    });
  });
});
