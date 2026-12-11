import { describe, expect, it } from "vitest";

import {
  EnsureAggregateError,
  EnsureError,
  createDefaultEnsureFactory,
  ensure,
  extendEnsure,
  is,
  type SoftFailure,
} from "../index";

function aggregateOf(run: () => unknown): EnsureAggregateError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(EnsureAggregateError);
    return error as EnsureAggregateError;
  }
  throw new Error("expected an EnsureAggregateError");
}

async function aggregateOfAsync(
  run: () => Promise<unknown>
): Promise<EnsureAggregateError> {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(EnsureAggregateError);
    return error as EnsureAggregateError;
  }
  throw new Error("expected an EnsureAggregateError");
}

describe("ensure.soft outside every scope", () => {
  it("throws at once, like a hard assertion: nothing is dropped silently", () => {
    expect(() => ensure.soft(1).toBe(2)).toThrow(EnsureError);
    ensure.soft(1).toBe(1);
  });

  it("stops at the first failure", () => {
    const reached: string[] = [];
    expect(() => {
      ensure.soft(1).toBe(2);
      reached.push("second");
    }).toThrow(EnsureError);
    expect(reached).toEqual([]);
  });
});

describe("ensure.all", () => {
  it("returns the callback's value when nothing failed", () => {
    const value = ensure.all(() => {
      ensure(1).toBe(1);
      ensure.soft("a").toBe("a");
      return { answer: 42 };
    });
    expect(value).toEqual({ answer: 42 });
  });

  it("returns undefined for a callback that returns nothing", () => {
    expect(ensure.all(() => undefined)).toBeUndefined();
  });

  it("collects hard assertions inside the block and keeps going", () => {
    const reached: string[] = [];
    const error = aggregateOf(() =>
      ensure.all(() => {
        ensure(1, { label: "first" }).toBe(2);
        reached.push("after first");
        ensure("b").toBe("c");
        reached.push("after second");
        ensure(3).toBe(3);
        reached.push("end");
      })
    );
    expect(reached).toEqual(["after first", "after second", "end"]);
    expect(error.failures).toHaveLength(2);
    expect(error.failures.map((failure) => failure.index)).toEqual([0, 1]);
  });

  it("collects soft checks too, in the order they happened, with hard ones interleaved", () => {
    const error = aggregateOf(() =>
      ensure.all(() => {
        ensure.soft(1, { label: "one" }).toBe(10);
        ensure(2, { label: "two" }).toBe(20);
        ensure.soft(3, { label: "three" }).toBe(30);
      })
    );
    expect(error.failures.map((failure) => failure.label)).toEqual([
      "one",
      "two",
      "three",
    ]);
    expect(error.failures.map((failure) => failure.matcher)).toEqual([
      "toBe",
      "toBe",
      "toBe",
    ]);
  });

  it("lists every failure, in order, in one message", () => {
    const error = aggregateOf(() =>
      ensure.all(() => {
        ensure(1, { label: "issues" }).toBe(2);
        ensure("x").toMatch(/y/);
        ensure([1]).toHaveLength(2);
      })
    );
    expect(error.name).toBe("EnsureAggregateError");
    expect(error.message.startsWith("3 assertions failed\n")).toBe(true);
    const first = error.message.indexOf("1) toBe [issues]");
    const second = error.message.indexOf("2) toMatch");
    const third = error.message.indexOf("3) toHaveLength");
    expect(first).toBeGreaterThan(-1);
    expect(second).toBeGreaterThan(first);
    expect(third).toBeGreaterThan(second);
    // each failure's own message is kept, indented under its heading
    expect(error.message).toContain("   Expected values to be strictly equal");
    expect(error.message).toContain("Received issues: 1");
  });

  it("says '1 assertion failed' for a single failure", () => {
    const error = aggregateOf(() => ensure.all(() => ensure(1).toBe(2)));
    expect(error.message.startsWith("1 assertion failed\n")).toBe(true);
    expect(error.failures).toHaveLength(1);
  });

  it("carries the structure reporters need: index, kind, matcher, label, message and the original error", () => {
    const error = aggregateOf(() =>
      ensure.all(() => {
        ensure(7, { label: "count" }).toBeGreaterThan(10);
      })
    );
    const [failure] = error.failures as readonly [SoftFailure];
    expect(failure.index).toBe(0);
    expect(failure.kind).toBe("assertion");
    expect(failure.matcher).toBe("toBeGreaterThan");
    expect(failure.label).toBe("count");
    expect(failure.message).toBe((failure.error as EnsureError).message);
    expect(failure.error).toBeInstanceOf(EnsureError);
    expect((failure.error as EnsureError).label).toBe("count");
  });

  it("collects failures from every chain operation: negation, navigation, each, map, pluck", () => {
    const rows = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const error = aggregateOf(() =>
      ensure.all(() => {
        ensure(1).not.toBe(1);
        ensure(rows).prop("length").toBe(5);
        ensure(rows).pluck("id").toEqual([9]);
        ensure(rows)
          .map((row) => row.id)
          .toContain(7);
        ensure(rows).each((row) => row.prop("id").toBeGreaterThan(1));
      })
    );
    expect(error.failures.map((failure) => failure.matcher)).toEqual([
      "toBe",
      "toBe",
      "toEqual",
      "toContain",
      "toBeGreaterThan",
    ]);
  });

  it("each collects a failure per failing element instead of stopping at the first", () => {
    const error = aggregateOf(() =>
      ensure.all(() => {
        ensure([1, 2, 3, 4], { label: "n" }).each((n) => n.toBeLessThan(3));
      })
    );
    expect(error.failures).toHaveLength(2);
    expect(error.failures.map((failure) => failure.label)).toEqual([
      "n (index 2)",
      "n (index 3)",
    ]);
  });

  it("keeps .value readable on a hard chain inside the block", () => {
    const seen = ensure.all(() => ensure({ id: 5 }).toBeDefined().value.id);
    expect(seen).toBe(5);
  });

  it("a failed navigation is recorded once and the rest of that chain is skipped", () => {
    const error = aggregateOf(() =>
      ensure.all(() => {
        ensure(5 as unknown as { x: number })
          .prop("x")
          .toBe(1)
          .toBe(2)
          .not.toBeNull();
        ensure("after").toBe("before");
      })
    );
    expect(error.failures.map((failure) => failure.matcher)).toEqual([
      "prop",
      "toBe",
    ]);
  });

  it("works with .rejects.toThrow inside an async block", async () => {
    const error = await aggregateOfAsync(() =>
      ensure.all(async () => {
        await ensure(Promise.resolve(1)).rejects.toThrow();
        await ensure(Promise.reject(new Error("x"))).rejects.toThrow("y");
        ensure(2).toBe(3);
      })
    );
    expect(error.failures.map((failure) => failure.matcher)).toEqual([
      "rejects.toThrow",
      "rejects.toThrow",
      "toBe",
    ]);
  });

  it("matcher values report like everywhere else", () => {
    const error = aggregateOf(() =>
      ensure.all(() => {
        ensure({ id: "x" }).toEqual({ id: is.any(Number) });
      })
    );
    expect(error.message).toContain("Any<Number>");
  });

  it("does not collect when nothing is collecting: plain ensure stays hard after the block", () => {
    ensure.all(() => ensure(1).toBe(1));
    expect(() => ensure(1).toBe(2)).toThrow(EnsureError);
  });

  describe("async", () => {
    it("returns a promise resolving to the callback's value", async () => {
      const result = ensure.all(async () => {
        await Promise.resolve();
        ensure(1).toBe(1);
        return "done";
      });
      expect(result).toBeInstanceOf(Promise);
      await expect(result).resolves.toBe("done");
    });

    it("collects across awaits, in order, and rejects with one aggregated error at the end", async () => {
      const order: string[] = [];
      const error = await aggregateOfAsync(() =>
        ensure.all(async () => {
          ensure(1, { label: "a" }).toBe(2);
          await new Promise((resolve) => setTimeout(resolve, 5));
          order.push("after timer");
          ensure.soft(2, { label: "b" }).toBe(3);
          await Promise.resolve();
          ensure(3, { label: "c" }).toBe(4);
          order.push("end");
        })
      );
      expect(order).toEqual(["after timer", "end"]);
      expect(error.failures.map((failure) => failure.label)).toEqual([
        "a",
        "b",
        "c",
      ]);
    });

    it("keeps concurrent blocks apart", async () => {
      const run = async (
        name: string,
        delay: number
      ): Promise<EnsureAggregateError> =>
        aggregateOfAsync(() =>
          ensure.all(async () => {
            await new Promise((resolve) => setTimeout(resolve, delay));
            ensure(name, { label: name }).toBe("never");
            await new Promise((resolve) => setTimeout(resolve, delay));
            ensure.soft(name, { label: `${name}-soft` }).toBe("never");
          })
        );
      const [slow, fast] = await Promise.all([run("slow", 8), run("fast", 1)]);
      expect(slow.failures.map((failure) => failure.label)).toEqual([
        "slow",
        "slow-soft",
      ]);
      expect(fast.failures.map((failure) => failure.label)).toEqual([
        "fast",
        "fast-soft",
      ]);
    });

    it("rejects with the original error when the async callback rejects and nothing was collected", async () => {
      const boom = new RangeError("async boom");
      await expect(
        ensure.all(async () => {
          await Promise.resolve();
          throw boom;
        })
      ).rejects.toBe(boom);
    });
  });

  describe("an error that is not an assertion", () => {
    it("is rethrown as is when nothing had failed", () => {
      const boom = new TypeError("not an assertion");
      expect(() =>
        ensure.all(() => {
          throw boom;
        })
      ).toThrow(boom);
      try {
        ensure.all(() => {
          throw boom;
        });
      } catch (error) {
        expect(error).toBe(boom);
      }
    });

    it("ends the block at once and is listed last, after what was collected", () => {
      const boom = new TypeError("cannot read properties of undefined");
      const reached: string[] = [];
      const error = aggregateOf(() =>
        ensure.all(() => {
          ensure(1).toBe(2);
          ensure.soft(2).toBe(3);
          throw boom;
          reached.push("unreachable");
        })
      );
      expect(reached).toEqual([]);
      expect(error.failures.map((failure) => failure.kind)).toEqual([
        "assertion",
        "assertion",
        "error",
      ]);
      const last = error.failures[2] as SoftFailure;
      expect(last.error).toBe(boom);
      expect(last.matcher).toBeUndefined();
      expect(last.message).toBe(
        "TypeError: cannot read properties of undefined"
      );
      expect((error as { cause?: unknown }).cause).toBe(boom);
      expect(error.message).toContain("3) unexpected error");
    });

    it("an unexpected error inside a soft chain's callback also ends the block", () => {
      const boom = new Error("selector exploded");
      const error = aggregateOf(() =>
        ensure.all(() => {
          ensure(1).toBe(2);
          ensure([1]).map(() => {
            throw boom;
          });
        })
      );
      expect(error.failures.map((failure) => failure.kind)).toEqual([
        "assertion",
        "error",
      ]);
    });

    it("an EnsureError thrown directly (not through a chain) counts as a failure", () => {
      const direct = new EnsureError({
        matcher: "custom",
        message: "custom failure",
      });
      const error = aggregateOf(() =>
        ensure.all(() => {
          ensure(1).toBe(2);
          throw direct;
        })
      );
      expect(error.failures.map((failure) => failure.matcher)).toEqual([
        "toBe",
        "custom",
      ]);
      expect(
        error.failures.every((failure) => failure.kind === "assertion")
      ).toBe(true);
      expect((error as { cause?: unknown }).cause).toBeUndefined();
    });
  });

  describe("nested blocks", () => {
    it("an inner block does not throw: its failures join the outer block, which reports once", () => {
      const reached: string[] = [];
      const error = aggregateOf(() =>
        ensure.all(() => {
          ensure(0, { label: "outer-before" }).toBe(1);
          const inner = ensure.all(() => {
            ensure(1, { label: "inner" }).toBe(2);
            return "inner value";
          });
          reached.push(`after inner: ${inner}`);
          ensure(2, { label: "outer-after" }).toBe(3);
        })
      );
      expect(reached).toEqual(["after inner: inner value"]);
      expect(error.failures.map((failure) => failure.label)).toEqual([
        "outer-before",
        "inner",
        "outer-after",
      ]);
      expect(error.failures.map((failure) => failure.index)).toEqual([0, 1, 2]);
    });

    it("a clean inner block inside a failing outer one is fine", () => {
      const error = aggregateOf(() =>
        ensure.all(() => {
          ensure.all(() => ensure(1).toBe(1));
          ensure(1).toBe(2);
        })
      );
      expect(error.failures).toHaveLength(1);
    });

    it("an unexpected error in the inner block ends the outer block, listing everything", () => {
      const boom = new Error("inner crash");
      const error = aggregateOf(() =>
        ensure.all(() => {
          ensure(1, { label: "outer" }).toBe(2);
          ensure.all(() => {
            ensure(1, { label: "inner" }).toBe(3);
            throw boom;
          });
        })
      );
      expect(
        error.failures.map((failure) => failure.label ?? failure.kind)
      ).toEqual(["outer", "inner", "error"]);
      expect(error.failures[2]?.error).toBe(boom);
    });

    it("an async inner block inside an async outer block", async () => {
      const error = await aggregateOfAsync(() =>
        ensure.all(async () => {
          await ensure.all(async () => {
            await Promise.resolve();
            ensure(1, { label: "inner" }).toBe(2);
          });
          ensure(2, { label: "outer" }).toBe(3);
        })
      );
      expect(error.failures.map((failure) => failure.label)).toEqual([
        "inner",
        "outer",
      ]);
    });

    it("an inner block that fails on its own, with no outer block collecting, throws", () => {
      const error = aggregateOf(() => ensure.all(() => ensure.soft(1).toBe(2)));
      expect(error.failures).toHaveLength(1);
    });
  });

  it("a chain that outlives its block throws instead of dropping the failure", () => {
    let leaked: ReturnType<typeof ensure.soft<number>> | undefined;
    ensure.all(() => {
      leaked = ensure.soft(1);
    });
    expect(() => leaked?.toBe(2)).toThrow(EnsureError);
    let leakedHard: ReturnType<typeof ensure<number>> | undefined;
    ensure.all(() => {
      leakedHard = ensure(1);
    });
    expect(() => leakedHard?.toBe(2)).toThrow(EnsureError);
  });
});

describe("ensure.soft", () => {
  it("collects into the enclosing ensure.all and carries on", () => {
    const error = aggregateOf(() =>
      ensure.all(() => {
        ensure.soft(1).toBe(2);
        ensure.soft(2).toBe(2);
        ensure.soft(3).toBe(4);
      })
    );
    expect(error.failures).toHaveLength(2);
  });

  it("takes a function subject: ensure.soft(() => JSON.parse(body)).toThrow()", () => {
    ensure.all(() => {
      ensure.soft(() => JSON.parse("{")).toThrow();
      ensure.soft(() => JSON.parse("{")).toThrow(SyntaxError);
    });
    const error = aggregateOf(() =>
      ensure.all(() => {
        ensure.soft(() => JSON.parse('{"ok":true}')).toThrow();
        ensure.soft(() => JSON.parse("{")).toThrow(TypeError);
      })
    );
    expect(error.failures.map((failure) => failure.matcher)).toEqual([
      "toThrow",
      "toThrow",
    ]);
  });

  it("has no .value at run time either, and is not thenable", async () => {
    const chain = ensure.soft(5) as unknown as {
      value?: unknown;
      then?: unknown;
    };
    expect(chain.value).toBeUndefined();
    expect("then" in chain && chain.then !== undefined).toBe(false);
    await expect(Promise.resolve(chain)).resolves.toBe(chain);
  });

  it("supports .not, tap and the navigation methods", () => {
    const tapped: unknown[] = [];
    const error = aggregateOf(() =>
      ensure.all(() => {
        ensure.soft(5).not.toBe(5);
        ensure
          .soft({ a: { b: 2 } })
          .tap((value) => tapped.push(value))
          .prop("a")
          .prop("b")
          .toBe(3);
        ensure
          .soft([1, 2])
          .map((n) => n * 2)
          .toEqual([2, 5]);
      })
    );
    expect(tapped).toEqual([{ a: { b: 2 } }]);
    expect(error.failures).toHaveLength(3);
  });

  it("each passes soft element chains, so every failing element is collected", () => {
    const error = aggregateOf(() =>
      ensure.all(() => {
        ensure.soft([1, 5, 6]).each((n) => n.toBeLessThan(3));
      })
    );
    expect(error.failures).toHaveLength(2);
  });

  it("keeps matcher failures from narrowing: a failed toBeDefined does not stop later checks", () => {
    const error = aggregateOf(() =>
      ensure.all(() => {
        ensure
          .soft(undefined as string | undefined)
          .toBeDefined()
          .toBe("x");
      })
    );
    expect(error.failures.map((failure) => failure.matcher)).toEqual([
      "toBeDefined",
      "toBe",
    ]);
  });

  it("supports rejects.toThrow", async () => {
    const error = await aggregateOfAsync(() =>
      ensure.all(async () => {
        await ensure.soft(Promise.resolve(1)).rejects.toThrow();
        await ensure.soft(Promise.reject(new Error("e"))).rejects.toThrow("e");
      })
    );
    expect(error.failures).toHaveLength(1);
  });

  it("propagates errors that are not assertion failures, even from a soft chain", () => {
    const boom = new Error("not an assertion");
    expect(() =>
      ensure.soft([1]).map(() => {
        throw boom;
      })
    ).toThrow(boom);
  });
});

describe("a hard chain whose failure is collected", () => {
  it("in ensure.all: what is chained after the failed check does not run, the next statement does", () => {
    const error = aggregateOf(() =>
      ensure.all(() => {
        ensure("abc").toContain("x").toContain("y").not.toBe("abc");
        ensure(1).toBe(2);
      })
    );
    expect(error.failures.map((f) => f.matcher)).toEqual(["toContain", "toBe"]);
  });

  it("in ensure.all: .value of a chain whose check failed throws that failure, listed once, and ends the block", () => {
    const reached: string[] = [];
    const error = aggregateOf(() =>
      ensure.all(() => {
        ensure(1).toBe(2);
        const maybe = undefined as { id: number } | undefined;
        const id = ensure(maybe).toBeDefined().value.id; // would be a TypeError
        reached.push(String(id));
      })
    );
    expect(reached).toEqual([]);
    expect(error).toBeInstanceOf(EnsureAggregateError);
    expect(error.failures.map((f) => f.matcher)).toEqual([
      "toBe",
      "toBeDefined",
    ]);
    expect(error.failures.every((f) => f.kind === "assertion")).toBe(true);
  });

  it("in ensure.all: .value after a passing check is the subject; the root chain's .value is always the subject", () => {
    const seen = ensure.all(() => ensure({ id: 5 }).toBeDefined().value.id);
    expect(seen).toBe(5);
    const error = aggregateOf(() =>
      ensure.all(() => {
        const chain = ensure(3);
        chain.toBe(4);
        expect(chain.value).toBe(3);
      })
    );
    expect(error.failures).toHaveLength(1);
  });

  it("ensure.soft.readable (a soft node's ensure): the same", () => {
    const reached: string[] = [];
    const error = aggregateOf(() =>
      ensure.all(() => {
        ensure.soft.readable("abc").toContain("x").toContain("y");
        ensure.soft.readable(1).toBe(1);
        reached.push("second statement");
        const v = ensure.soft
          .readable(undefined as string | undefined)
          .toBeDefined().value.length;
        reached.push(String(v));
      })
    );
    expect(reached).toEqual(["second statement"]);
    expect(error.failures.map((f) => f.matcher)).toEqual([
      "toContain",
      "toBeDefined",
    ]);
  });

  it("ensure.soft is as it was: every check of the chain runs, and there is no .value", () => {
    const error = aggregateOf(() =>
      ensure.all(() => {
        const chain = ensure.soft("abc").toContain("x").toContain("y");
        expect((chain as unknown as { value: unknown }).value).toBeUndefined();
      })
    );
    expect(error.failures.map((f) => f.matcher)).toEqual([
      "toContain",
      "toContain",
    ]);
  });

  it("a custom matcher chained after a failed one does not see a subject it was not typed for", () => {
    const calls: string[] = [];
    const ext = extendEnsure({
      matchers: {
        toHaveStatus: (subject: { status: number }, _ctx, expected: number) => {
          calls.push("toHaveStatus");
          if (subject.status !== expected)
            throw new EnsureError({
              matcher: "toHaveStatus",
              message: `status ${subject.status}`,
              actual: subject.status,
            });
        },
        toHaveData: (subject: { data: string }) => {
          calls.push("toHaveData");
          subject.data.length; // a TypeError on the 500 reply
        },
      },
    });
    // The subject is a reply the second matcher was not typed for, which is the point.
    type ReplyChain = {
      toHaveStatus(n: number): ReplyChain;
      toHaveData(): ReplyChain;
    };
    const asReply = (chain: unknown): ReplyChain => chain as ReplyChain;
    const error = aggregateOf(() =>
      ext.all(() => {
        asReply(ext({ status: 500 }))
          .toHaveStatus(200)
          .toHaveData();
        asReply(ext.soft.readable({ status: 500 }))
          .toHaveStatus(200)
          .toHaveData();
      })
    );
    expect(calls).toEqual(["toHaveStatus", "toHaveStatus"]);
    expect(error.failures.map((f) => f.kind)).toEqual([
      "assertion",
      "assertion",
    ]);
  });

  it("resolves: the chain after a failed awaited check is over too", async () => {
    let error: EnsureAggregateError | undefined;
    const reached: string[] = [];
    try {
      await ensure.all(async () => {
        const chain = await ensure(
          Promise.resolve(undefined as string | undefined)
        ).resolves.toBeDefined();
        const n = (chain as unknown as { value: string }).value.length;
        reached.push(String(n));
      });
    } catch (e) {
      error = e as EnsureAggregateError;
    }
    expect(reached).toEqual([]);
    expect(error?.failures.map((f) => f.matcher)).toEqual(["toBeDefined"]);
  });

  it("nested blocks list the failure once", () => {
    const error = aggregateOf(() =>
      ensure.all(() => {
        ensure.all(() => {
          ensure(undefined as string | undefined).toBeDefined().value.length;
        });
      })
    );
    expect(error.failures.map((f) => f.matcher)).toEqual(["toBeDefined"]);
  });
});

describe("on the plugin facade", () => {
  it("world-bound ensure exposes soft and all", () => {
    const facade = createDefaultEnsureFactory<object>()({});
    expect(facade.all).toBe(ensure.all);
    const error = aggregateOf(() =>
      facade.all(() => {
        facade.soft(1).toBe(2);
        facade(2).toBe(3);
      })
    );
    expect(error.failures).toHaveLength(2);
  });
});
