/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, describe, expect, it } from "vitest";

import { runInStepScope } from "../../../executor/src/step-scope";
import {
  EnsureAggregateError,
  EnsureError,
  UnawaitedAssertionError,
  ensure as baseEnsure,
  extendEnsure,
  insideAll,
  isReservedMatcherName,
  MatcherDefinitionError,
  reservedMatcherNames,
  type CustomMatcher,
} from "../index";

/**
 * `extendEnsure` is the hook for matchers a host owns: they are on every chain the returned `ensure` makes, as the built-ins
 * are, and one with a built-in's name replaces it.
 */

const fail = (matcher: string, message: string, actual?: unknown): never => {
  throw new EnsureError({ matcher, message, actual });
};

/** `toBeEven`, honouring `.not` itself (the chain does not invert a custom verdict). */
const toBeEven: CustomMatcher = (subject: number, { isNot, label }) => {
  const even = subject % 2 === 0;
  if (even === isNot) {
    fail("toBeEven", `${label ?? "received"} ${subject} is ${isNot ? "" : "not "}even`, subject);
  }
};

/** A `toEqual` that ignores case, so a view that ran the built-in would not notice a difference of case. */
const toEqual: CustomMatcher = (subject: string, { isNot }, expected: string) => {
  const same = String(subject).toLowerCase() === String(expected).toLowerCase();
  if (same === isNot) {
    fail("toEqual", `${subject} ${isNot ? "equals" : "is not"} ${expected}, ignoring case`, subject);
  }
};

/** An asynchronous verdict: the number is below ten, known after a tick. */
const toBeSoon: CustomMatcher = async (subject: number, { isNot }) => {
  await new Promise((resolve) => setTimeout(resolve, 2));
  if (subject < 10 === isNot) {
    fail("toBeSoon", `${subject} is ${isNot ? "" : "not "}soon`, subject);
  }
};

const extended = extendEnsure({ matchers: { toBeEven, toEqual, toBeSoon } });

const failureOf = async (run: () => unknown): Promise<any> => {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("expected a failure");
};

const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => unhandled.push(reason);
process.on("unhandledRejection", onUnhandled);
afterEach(() => {
  expect(unhandled).toEqual([]);
  unhandled.length = 0;
});

describe("extendEnsure", () => {
  describe("a plain chain", () => {
    it("has the matcher, with the built-ins still there", () => {
      extended(4).toBeEven();
      extended(4).toBeGreaterThan(3).toBeEven();
      expect(() => extended(3).toBeEven()).toThrow(EnsureError);
    });

    it("tells the matcher whether the chain is negated and how it is labelled", async () => {
      extended(3).not.toBeEven();
      extended(3).not.not.not.toBeEven();
      const error = await failureOf(() => extended(3, { label: "the count" }).toBeEven());
      expect(error.message).toContain("the count 3 is not even");
      expect((await failureOf(() => extended(4).not.toBeEven())).message).toContain("received 4 is even");
    });

    it("replaces a built-in of the same name, and leaves the base `ensure` alone", () => {
      extended("a").toEqual("A");
      expect(() => baseEnsure("a").toEqual("A")).toThrow(EnsureError);
      expect(() => extended("a").toEqual("b")).toThrow(/ignoring case/);
    });

    it("does not touch the base `ensure`: it has no such matcher", () => {
      expect((baseEnsure(2) as unknown as Record<string, unknown>).toBeEven).toBeUndefined();
    });

    it("gives a failure that is not an assertion failure back as it is", () => {
      const broken = extendEnsure({ matchers: { toBeBroken: () => { throw new RangeError("a mistake in the matcher"); } } });
      expect(() => (broken(1) as any).toBeBroken()).toThrow(RangeError);
    });
  });

  describe("chains made from a chain", () => {
    it("carry the matcher: each, map, pluck, prop, toSatisfyAll and the labels", async () => {
      extended([2, 4]).each((n: any) => n.toBeEven());
      (extended([1, 2]).map((n) => n * 2) as any).each((n: any) => n.toBeEven());
      (extended([{ n: 2 }]).pluck("n") as any).each((n: any) => n.toBeEven());
      (extended({ n: 2 }).prop("n") as any).toBeEven();
      extended([2, 4]).toSatisfyAll((n: any) => n.toBeEven());
      extended(["a"]).each((word: any) => word.toEqual("A"));
      const error = await failureOf(() => extended([2, 3], { label: "numbers" }).each((n: any) => n.toBeEven(), {}));
      expect(error.message).toContain("numbers (index 1) 3 is not even");
    });

    it("carry it through `.not` at every step of a navigation", () => {
      extended([1, 3]).each((n: any) => n.not.toBeEven());
      (extended({ n: 3 }).prop("n") as any).not.toBeEven();
    });
  });

  describe("resolves and rejects", () => {
    it("run the matcher on the resolved value, with a built-in's name shadowed too", async () => {
      await extended(Promise.resolve("a")).resolves.toEqual("A");
      await (extended(Promise.resolve(4)).resolves as any).toBeEven();
      await (extended(Promise.resolve(3)).resolves as any).not.toBeEven();
      await (extended(Promise.resolve(3)).not.resolves as any).toBeEven();
      await (extended(Promise.resolve(2)).resolves as any).toBeGreaterThan(1);
      expect(baseEnsure(Promise.resolve("a")).resolves.toEqual("A")).rejects.toBeInstanceOf(EnsureError);
    });

    it("fail like the matcher does, with `resolves.` in front of the matcher", async () => {
      const error = await failureOf(() => (extended(Promise.resolve(3)).resolves as any).toBeEven());
      expect(error).toBeInstanceOf(EnsureError);
      expect(error.message).toContain("received 3 is not even");
    });

    it("leave `rejects.toThrow` as it is", async () => {
      await extended(Promise.reject(new Error("closed"))).rejects.toThrow("closed");
      expect(await failureOf(() => extended(Promise.resolve(1)).rejects.toThrow())).toBeInstanceOf(EnsureError);
    });

    it("are collected by a soft chain, which carries on with the resolved value", async () => {
      const error = await failureOf(() =>
        extendEnsure({ matchers: { toBeEven } }).all(async () => {
          await (extended.soft(Promise.resolve(3)).resolves as any).toBeEven();
          await (extended.soft(Promise.resolve(5)).resolves as any).toBeEven();
        })
      );
      expect(error).toBeInstanceOf(EnsureAggregateError);
      expect(error.failures).toHaveLength(2);
    });

    it("wait for an asynchronous verdict", async () => {
      await (extended(Promise.resolve(3)).resolves as any).toBeSoon();
      const error = await failureOf(() => (extended(Promise.resolve(30)).resolves as any).toBeSoon());
      expect(error).toBeInstanceOf(EnsureError);
      expect(error.message).toContain("30 is not soon");
      await (extended(Promise.resolve(30)).resolves as any).not.toBeSoon();
    });
  });

  describe("eventually", () => {
    it("runs the matcher on each attempt, shadowing included", async () => {
      await (extended.eventually(() => "a", { attempts: 1 }) as any).toEqual("A");
      let tries = 0;
      await (extended.eventually(() => (tries += 1), { attempts: 5, interval: 1 }) as any).toBeEven();
      expect(tries).toBe(2);
      await (extended.eventually(() => 3, { attempts: 1 }) as any).not.toBeEven();
      const error = await failureOf(() => (extended.eventually(() => 3, { attempts: 2, interval: 1 }) as any).toBeEven());
      expect(error.message).toContain("received 3 is not even");
    });

    it("waits for an asynchronous verdict on every attempt", async () => {
      let value = 30;
      await (extended.eventually(() => { const current = value; value = 1; return current; }, { attempts: 3, interval: 1 }) as any).toBeSoon();
      expect(value).toBe(1);
      expect(await failureOf(() => (extended.eventually(() => 30, { attempts: 2, interval: 1 }) as any).toBeSoon())).toBeInstanceOf(EnsureError);
    });

    it("has a soft form that collects the final failure", async () => {
      const error = await failureOf(() =>
        extended.all(async () => {
          await (extended.soft.eventually(() => 3, { attempts: 1 }) as any).toBeEven();
        })
      );
      expect(error).toBeInstanceOf(EnsureAggregateError);
    });
  });

  describe("ensure.soft and ensure.all", () => {
    it("collect the matcher's failure like a built-in's", async () => {
      const error = await failureOf(() =>
        extended.all(() => {
          (extended.soft(3) as any).toBeEven();
          extended(5).toBeEven();
          extended(1).toBe(2);
        })
      );
      expect(error).toBeInstanceOf(EnsureAggregateError);
      expect(error.failures.map((failure: { matcher: string }) => failure.matcher)).toEqual(["toBeEven", "toBeEven", "toBe"]);
    });

    it("keep an `ensure.all` block that nobody asked to wait: it returns its value", () => {
      expect(extended.all(() => { extended(2).toBeEven(); return "ok"; })).toBe("ok");
      expect(baseEnsure.all(() => "plain")).toBe("plain");
    });
  });

  describe("an asynchronous matcher", () => {
    it("is waited for by an async block, and its failure is listed with the others", async () => {
      const error = await failureOf(() =>
        extended.all(async () => {
          extended(30).toBeSoon();
          extended(1).toBe(2);
        })
      );
      expect(error).toBeInstanceOf(EnsureAggregateError);
      expect(error.failures.map((failure: { matcher: string }) => failure.matcher).sort()).toEqual(["toBe", "toBeSoon"]);
    });

    it("makes a block with a synchronous callback return a promise", async () => {
      const result = extended.all(() => {
        extended(3).toBeSoon();
        return "ok";
      });
      expect(result).toBeInstanceOf(Promise);
      expect(await result).toBe("ok");
      const error = await failureOf(() => extended.all(() => { extended(30).toBeSoon(); }));
      expect(error).toBeInstanceOf(EnsureAggregateError);
      expect(error.failures).toHaveLength(1);
    });

    it("is held by the block it started in, so a nested block's late failure joins the outer one", async () => {
      const error = await failureOf(() =>
        extended.all(async () => {
          await extended.all(async () => { extended(30).toBeSoon(); });
          extended(5).toBeEven();
        })
      );
      expect(error).toBeInstanceOf(EnsureAggregateError);
      expect(error.failures).toHaveLength(2);
    });

    it("lets a passing verdict through, and a negated one fail", async () => {
      await extended.all(async () => { extended(3).toBeSoon(); extended(30).not.toBeSoon(); });
      const error = await failureOf(() => extended.all(async () => { extended(3).not.toBeSoon(); }));
      expect(error.failures[0].error.message).toContain("3 is soon");
    });

    it("rethrows an error that is not an assertion failure, instead of dropping it", async () => {
      const crashing = extendEnsure({ matchers: { toCrash: async () => { throw new TypeError("not an assertion"); } } });
      const error = await failureOf(() => crashing.all(async () => { (crashing(1) as any).toCrash(); }));
      expect(error).toBeInstanceOf(TypeError);
    });

    it("is waited for when the callback itself throws an assertion failure", async () => {
      const error = await failureOf(() =>
        extended.all(async () => {
          extended(30).toBeSoon();
          throw new EnsureError({ matcher: "custom", message: "the callback failed" });
        })
      );
      expect(error).toBeInstanceOf(EnsureAggregateError);
      expect(error.failures).toHaveLength(2);
    });

    it("outside any block goes to `track`, which the host waits on", async () => {
      const tracked: Promise<unknown>[] = [];
      const hosted = extendEnsure({ matchers: { toBeSoon }, track: (verdict) => tracked.push(verdict) });
      (hosted(3) as any).toBeSoon();
      (hosted(30) as any).toBeSoon();
      const settled = await Promise.allSettled(tracked);
      expect(settled.map((outcome) => outcome.status)).toEqual(["fulfilled", "rejected"]);
    });

    it("outside any block and without `track` is an error that names the fix", () => {
      const error = (() => { try { (extended(3) as any).toBeSoon(); } catch (thrown) { return thrown as Error; } return undefined; })();
      expect(error).toBeInstanceOf(TypeError);
      expect(error?.message).toContain("ensure.all");
    });

    it("fails a step that does not await the promise of a block it made asynchronous (AM5001)", async () => {
      const error = await failureOf(() =>
        runInStepScope(async () => {
          extended.all(() => { extended(3).toBeSoon(); });
        })
      );
      expect(error).toBeInstanceOf(UnawaitedAssertionError);
    });

    it("does not fail a step that awaited it", async () => {
      await runInStepScope(async () => {
        await extended.all(() => { extended(3).toBeSoon(); });
      });
    });
  });

  describe("a verdict that is recorded is always reported", () => {
    const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const crashing = extendEnsure({
      matchers: {
        toCrash: async () => {
          throw new Error("the matcher broke");
        },
        toBeSoon,
      },
      track: () => undefined,
    });

    it("rethrows a crash that settled while the block awaited other work", async () => {
      const error = await failureOf(() =>
        crashing.all(async () => {
          (crashing(1) as any).toCrash();
          await later(15);
        })
      );
      expect(error).toBeInstanceOf(Error);
      expect(error.message).toBe("the matcher broke");
    });

    it("rethrows it from a block with a synchronous callback, once the crash has settled", async () => {
      const error = await failureOf(() =>
        crashing.all(() => {
          (crashing(1) as any).toCrash();
        })
      );
      expect(error.message).toBe("the matcher broke");
    });

    it("lists the failures collected before the crash with it, and keeps the crash as the cause", async () => {
      const error = await failureOf(() =>
        crashing.all(async () => {
          crashing(1).toBe(2);
          (crashing(1) as any).toCrash();
          await later(15);
        })
      );
      expect(error).toBeInstanceOf(EnsureAggregateError);
      expect(error.cause.message).toBe("the matcher broke");
      expect(error.failures.map((failure: { kind: string }) => failure.kind)).toEqual(["assertion", "error"]);
    });

    it("does not lose the crash when the callback throws an assertion failure as well", async () => {
      const error = await failureOf(() =>
        crashing.all(async () => {
          (crashing(1) as any).toCrash();
          await later(15);
          throw new EnsureError({ matcher: "custom", message: "the callback failed" });
        })
      );
      expect(error).toBeInstanceOf(EnsureAggregateError);
      expect(error.cause.message).toBe("the matcher broke");
      expect(error.failures.some((failure: { message: string }) => failure.message.includes("the callback failed"))).toBe(true);
    });

    it("rethrows a crash of a nested block through the outer one", async () => {
      const error = await failureOf(() =>
        crashing.all(async () => {
          await crashing.all(async () => {
            (crashing(1) as any).toCrash();
            await later(15);
          });
        })
      );
      expect(error.message).toBe("the matcher broke");
    });

    it("rethrows a crash from a chain a view returned, which the view no longer owns", async () => {
      const error = await failureOf(() =>
        crashing.all(async () => {
          const chain = (await (crashing(Promise.resolve(30)).resolves as any).toBe(30)) as any;
          chain.toCrash();
          await later(15);
        })
      );
      expect(error.message).toBe("the matcher broke");
    });

    it("reports a failing asynchronous matcher on the chain `resolves` returned, in a block", async () => {
      const error = await failureOf(() =>
        extended.all(async () => {
          const chain = (await (extended(Promise.resolve(30)).resolves as any).toBe(30)) as any;
          chain.toBeSoon();
        })
      );
      expect(error).toBeInstanceOf(EnsureAggregateError);
      expect(error.failures.map((failure: { matcher: string }) => failure.matcher)).toEqual(["toBeSoon"]);
    });

    it("reports it for a soft chain, in a block", async () => {
      const error = await failureOf(() =>
        extended.all(async () => {
          const chain = (await (extended.soft(Promise.resolve(30)).resolves as any).toBe(30)) as any;
          chain.toBeSoon();
        })
      );
      expect(error).toBeInstanceOf(EnsureAggregateError);
      expect(error.failures).toHaveLength(1);
    });

    it("reports it outside a block, through `track`, for `resolves` and for `eventually`", async () => {
      const tracked: Promise<unknown>[] = [];
      const hosted = extendEnsure({ matchers: { toBeSoon }, track: (verdict) => tracked.push(verdict) });
      const afterResolves = (await (hosted(Promise.resolve(30)).resolves as any).toBe(30)) as any;
      afterResolves.toBeSoon();
      const afterEventually = (await (hosted.eventually(() => 30, { attempts: 1 }) as any).toBe(30)) as any;
      afterEventually.toBeSoon();
      expect(tracked).toHaveLength(2);
      expect((await Promise.allSettled(tracked)).map((outcome) => outcome.status)).toEqual(["rejected", "rejected"]);
    });

    it("reports it for the chain `eventually` returned, hard and soft, in a block", async () => {
      const hard = await failureOf(() =>
        extended.all(async () => {
          const chain = (await (extended.eventually(() => 30, { attempts: 1 }) as any).toBe(30)) as any;
          chain.toBeSoon();
        })
      );
      expect(hard).toBeInstanceOf(EnsureAggregateError);
      expect(hard.failures).toHaveLength(1);
      const soft = await failureOf(() =>
        extended.all(async () => {
          const chain = (await (extended.soft.eventually(() => 30, { attempts: 1 }) as any).toBe(30)) as any;
          chain.toBeSoon();
        })
      );
      expect(soft).toBeInstanceOf(EnsureAggregateError);
      expect(soft.failures).toHaveLength(1);
    });

    it("still waits for the matcher a view itself runs: the view's call rejects, nothing is left over", async () => {
      const tracked: Promise<unknown>[] = [];
      const hosted = extendEnsure({ matchers: { toBeSoon }, track: (verdict) => tracked.push(verdict) });
      expect(await failureOf(() => (hosted(Promise.resolve(30)).resolves as any).toBeSoon())).toBeInstanceOf(EnsureError);
      expect(await failureOf(() => (hosted.eventually(() => 30, { attempts: 1 }) as any).toBeSoon())).toBeInstanceOf(EnsureError);
      expect(tracked).toHaveLength(0);
    });

    it("does not drop a verdict of a chain used after its block ended: it goes to `track`, or is an error", async () => {
      const tracked: Promise<unknown>[] = [];
      const hosted = extendEnsure({ matchers: { toBeSoon }, track: (verdict) => tracked.push(verdict) });
      let leaked: any;
      hosted.all(() => {
        leaked = hosted(30);
      });
      leaked.toBeSoon();
      expect(tracked).toHaveLength(1);
      let bare: any;
      extended.all(() => {
        bare = extended(30);
      });
      expect(() => bare.toBeSoon()).toThrow(TypeError);
    });
  });

  describe("a callback that is checked synchronously (toSatisfyAll, toSatisfyAny)", () => {
    // `2` satisfies the check, `1` does not: a verdict that is not known when the element is checked would read `1` as a pass.
    it("runs a synchronous custom matcher on each element, and combines the verdicts", () => {
      extended([1, 2]).toSatisfyAny((n: any) => n.toBeEven());
      extended([2, 4]).toSatisfyAll((n: any) => n.toBeEven());
      expect(() => extended([1, 3]).toSatisfyAny((n: any) => n.toBeEven())).toThrow(EnsureError);
      expect(() => extended([2, 3]).toSatisfyAll((n: any) => n.toBeEven())).toThrow(EnsureError);
      extended([1, 3]).not.toSatisfyAny((n: any) => n.toBeEven());
    });

    it("rejects an asynchronous custom matcher in the callback, outside a block", () => {
      for (const run of [
        () => extended([1, 2]).toSatisfyAny((n: any) => n.toBeSoon()),
        () => extended([1, 2]).toSatisfyAll((n: any) => n.toBeSoon()),
        () => extended([1, 2]).not.toSatisfyAny((n: any) => n.toBeSoon()),
      ]) {
        expect(run).toThrow(TypeError);
        expect(run).toThrow(/is asynchronous/);
      }
    });

    it("rejects it inside a block, where it would have been recorded against the block", async () => {
      const error = await failureOf(() => extended.all(() => extended([1, 2]).toSatisfyAny((n: any) => n.toBeSoon())));
      expect(error).toBeInstanceOf(TypeError);
      const inAsync = await failureOf(() => extended.all(async () => extended([1, 2]).toSatisfyAny((n: any) => n.toBeSoon())));
      expect(inAsync).toBeInstanceOf(TypeError);
      expect(inAsync.message).toContain("toSatisfyAny");
      const soft = await failureOf(() => extended.all(() => (extended.soft([1, 2]) as any).toSatisfyAll((n: any) => n.toBeSoon())));
      expect(soft).toBeInstanceOf(TypeError);
    });

    it("rejects it through `.not`, `prop` and `pluck` inside the callback too", () => {
      expect(() => extended([{ n: 1 }]).toSatisfyAll((row: any) => row.prop("n").not.toBeSoon())).toThrow(TypeError);
      expect(() => extended([[1]]).toSatisfyAll((row: any) => row.each((n: any) => n.toBeSoon()))).toThrow(TypeError);
    });

    it("still allows an asynchronous matcher in an `each` callback, which does not combine verdicts", async () => {
      const error = await failureOf(() => extended.all(async () => extended([1, 30]).each((n: any) => n.toBeSoon())));
      expect(error).toBeInstanceOf(EnsureAggregateError);
      expect(error.failures).toHaveLength(1);
    });
  });

  describe("ensure.soft outside a block, in a step", () => {
    it("records asynchronous failures into the step's collection, in call order, and the host waits for them", async () => {
      const tracked: Promise<unknown>[] = [];
      const hosted = extendEnsure({ matchers: { toBeEven, toBeSoon }, track: (verdict) => tracked.push(verdict) });
      const error = await failureOf(() =>
        runInStepScope(async () => {
          (hosted.soft(30) as any).toBeSoon();
          (hosted.soft(3) as any).toBeEven();
          (hosted.soft(40) as any).toBeSoon();
          await Promise.all(tracked);
        })
      );
      expect(error).toBeInstanceOf(EnsureAggregateError);
      expect(error.failures.map((failure: { error: { actual: unknown } }) => failure.error.actual)).toEqual([30, 3, 40]);
      expect(error.failures.map((failure: { index: number }) => failure.index)).toEqual([0, 1, 2]);
    });

    it("records nothing for a passing one", async () => {
      const tracked: Promise<unknown>[] = [];
      const hosted = extendEnsure({ matchers: { toBeSoon }, track: (verdict) => tracked.push(verdict) });
      await runInStepScope(async () => {
        (hosted.soft(3) as any).toBeSoon();
        await Promise.all(tracked);
      });
    });

    it("hands a crash to the host's promise, not the collection", async () => {
      const tracked: Promise<unknown>[] = [];
      const hosted = extendEnsure({
        matchers: { toCrash: async () => { throw new Error("the matcher broke"); } },
        track: (verdict) => tracked.push(verdict),
      });
      await runInStepScope(async () => {
        (hosted.soft(1) as any).toCrash();
        const [settled] = await Promise.allSettled(tracked);
        expect(settled?.status).toBe("rejected");
      });
    });
  });

  describe("the names a matcher cannot take", () => {
    const refused = ["fail", "state", "runCustom", "viewChain", "takeVerdicts", "createContext", "rewrap", "origin", "constructor", "then", "not", "value", "tap", "each", "map", "pluck", "prop", "resolves", "rejects", "toString", "hasOwnProperty"];

    it("are refused when the extension is made, with AM5002 and the name", () => {
      for (const name of refused) {
        const make = () => extendEnsure({ matchers: { [name]: () => undefined } });
        expect(make).toThrow(MatcherDefinitionError);
        expect(make).toThrow(new RegExp(`AM5002.*"${name}"`));
      }
    });

    it("are not silently taken: a matcher named `fail` does not replace the engine's own failure", () => {
      expect(() => extendEnsure({ matchers: { fail: () => undefined } })(1).toBe(2)).toThrow(/AM5002/);
      expect(() => baseEnsure(1).toBe(2)).toThrow(EnsureError);
    });

    it("are refused for a value that is not a function", () => {
      expect(() => extendEnsure({ matchers: { toBeNice: 5 as never } })).toThrow(/AM5002.*function/);
    });

    it("say which names are reserved, derived from the chain itself", () => {
      expect(isReservedMatcherName("fail")).toBe(true);
      expect(isReservedMatcherName("toBe")).toBe(false);
      expect(isReservedMatcherName("toBeEven")).toBe(false);
      expect(reservedMatcherNames()).toEqual(expect.arrayContaining(["not", "value", "tap", "state", "runCustom", "fail"]));
      // A public matcher is never reserved, so overriding one stays allowed.
      expect(reservedMatcherNames().filter((name) => /^to[A-Z]/.test(name) && !Object.getOwnPropertyNames(Object.prototype).includes(name))).toEqual([]);
    });

    it("leave the public matchers free to be replaced", () => {
      const replaced = extendEnsure({ matchers: { toBe: () => undefined } });
      replaced(1).toBe(2);
    });

    it("keep the engine's views to its public matchers: an internal is not offered under `resolves`", async () => {
      expect((baseEnsure(Promise.resolve(1)).resolves as any).takeVerdicts).toBeUndefined();
      expect((baseEnsure(Promise.resolve(1)).resolves as any).runCustom).toBeUndefined();
      expect((baseEnsure(Promise.resolve(1)).resolves as any).createContext).toBeUndefined();
    });
  });

  describe("insideAll", () => {
    it("says whether an `ensure.all` block is running", async () => {
      expect(insideAll()).toBe(false);
      baseEnsure.all(() => { expect(insideAll()).toBe(true); });
      await baseEnsure.all(async () => { await Promise.resolve(); expect(insideAll()).toBe(true); });
      expect(insideAll()).toBe(false);
    });
  });
});
