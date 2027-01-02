/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, describe, expect, it } from "vitest";

import { runInStepScope } from "../../../executor/src/step-scope";
import { EnsureAggregateError, EnsureError, extendEnsure, type CustomMatcher } from "../index";

/** An asynchronous matcher's call gives a chain that can be awaited: the await waits for the verdict. */

const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const events: string[] = [];

const toBeSoon: CustomMatcher = async (subject: number, { isNot }) => {
  await later(5);
  events.push(`judged ${subject}`);
  if (subject < 10 === isNot) {
    throw new EnsureError({ matcher: "toBeSoon", message: `${subject} is ${isNot ? "" : "not "}soon`, actual: subject });
  }
};

/** Fails before it awaits anything: its promise is already rejected when the call returns. */
const toFailAtOnce: CustomMatcher = async () => {
  throw new EnsureError({ matcher: "toFailAtOnce", message: "failed at once" });
};

const toCrash: CustomMatcher = async () => {
  await later(1);
  throw new RangeError("the matcher broke");
};

const toBeEven: CustomMatcher = (subject: number) => {
  if (subject % 2 !== 0) {
    throw new EnsureError({ matcher: "toBeEven", message: `${subject} is not even` });
  }
};

/** A host like the suite tree's: it keeps what it is handed and waits for all of it when the step ends. */
const hosted = () => {
  const tracked: Promise<unknown>[] = [];
  const ensure = extendEnsure({ matchers: { toBeSoon, toFailAtOnce, toCrash, toBeEven }, track: (verdict) => tracked.push(verdict) });
  const step = (body: (ensureAny: any) => unknown) =>
    runInStepScope(async () => {
      await body(ensure);
      const outcomes = await Promise.allSettled(tracked.splice(0));
      const rejected = outcomes.find((outcome): outcome is PromiseRejectedResult => outcome.status === "rejected");
      if (rejected) {
        throw rejected.reason;
      }
    });
  /** What the host was told, once the code has run. */
  const reported = async () => (await Promise.allSettled(tracked)).filter((outcome) => outcome.status === "rejected");
  return { ensure: ensure as any, step, reported };
};

const failureOf = async (run: () => unknown): Promise<any> => {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("expected a failure");
};

const firstLine = (failure: { readonly message: string }) => failure.message.split("\n")[0];

const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => unhandled.push(reason);
process.on("unhandledRejection", onUnhandled);
afterEach(async () => {
  await later(10);
  expect(unhandled).toEqual([]);
  unhandled.length = 0;
  events.length = 0;
});

describe("awaiting an asynchronous matcher", () => {
  it("waits for the verdict before the next line runs", async () => {
    const { step } = hosted();
    await step(async (ensure) => {
      await ensure(3).toBeSoon();
      events.push("next line");
    });
    expect(events).toEqual(["judged 3", "next line"]);
  });

  it("rejects at that line, with the failure, and the next line does not run", async () => {
    const { step } = hosted();
    const error = await failureOf(() =>
      step(async (ensure) => {
        await ensure(30).toBeSoon();
        events.push("next line");
      })
    );
    expect(error).toBeInstanceOf(EnsureError);
    expect(firstLine(error)).toBe("30 is not soon");
    expect(events).toEqual(["judged 30"]);
    expect(error.stack).toContain("awaited.test.ts");
  });

  it("is reported once: the host is not told of a failure the caller took", async () => {
    for (const call of ["toBeSoon", "toFailAtOnce"]) {
      const { ensure, step, reported } = hosted();
      let caught: unknown;
      await step(async () => {
        try {
          await ensure(30)[call]();
        } catch (error) {
          caught = error;
        }
      });
      expect(caught).toBeInstanceOf(EnsureError);
      expect(await reported()).toEqual([]);
    }
  });

  it("is reported once when it is awaited later than it was called", async () => {
    const { step } = hosted();
    let caught = 0;
    await step(async (ensure) => {
      const pending = ensure(30).toFailAtOnce();
      await later(5);
      await pending.then(undefined, () => (caught += 1));
    });
    expect(caught).toBe(1);
  });

  it("gives a plain chain, which can be chained on", async () => {
    const { step } = hosted();
    await step(async (ensure) => {
      const chain = await ensure(4).toBeSoon();
      expect(chain.then).toBeUndefined();
      expect(chain.value).toBe(4);
      (await ensure(4).toBeSoon()).toBeEven().toBe(4);
    });
    const error = await failureOf(() => step(async (ensure) => (await ensure(3).toBeSoon()).toBeEven()));
    expect(firstLine(error)).toBe("3 is not even");
  });

  it("waits for every verdict when one asynchronous matcher is chained on another", async () => {
    const { step } = hosted();
    const error = await failureOf(() => step(async (ensure) => await ensure(30).toBeSoon().toBeSoon()));
    expect(firstLine(error)).toBe("30 is not soon");
    await step(async (ensure) => await ensure(3).toBeSoon().toBeSoon());
    expect(events.filter((event) => event === "judged 3")).toHaveLength(2);
  });

  it("works through `.not`, `Promise.all` and a returned chain", async () => {
    const { step } = hosted();
    await step(async (ensure) => {
      await ensure(30).not.toBeSoon();
      await Promise.all([ensure(1).toBeSoon(), ensure(2).toBeSoon()]);
    });
    const error = await failureOf(() => step((ensure) => ensure(30).toBeSoon()));
    expect(firstLine(error)).toBe("30 is not soon");
  });

  it("rejects with what a matcher crashed with, once", async () => {
    const { step, reported } = hosted();
    let caught: unknown;
    await step(async (ensure) => {
      caught = await failureOf(() => ensure(1).toCrash());
    });
    expect(caught).toBeInstanceOf(RangeError);
    expect(await reported()).toEqual([]);
  });

  it("leaves a synchronous matcher's chain as it was: not thenable", () => {
    const { ensure } = hosted();
    const chain = ensure(4);
    expect(chain.toBeEven()).toBe(chain);
    expect(chain.then).toBeUndefined();
  });
});

describe("the chain after an asynchronous matcher", () => {
  it("is waited for at whichever link is awaited, and fails with the asynchronous matcher's failure", async () => {
    const links: ((ensure: any) => any)[] = [
      (ensure) => ensure(30).toBeSoon().toBeEven(),
      (ensure) => ensure(30).toBeSoon().toBeEven().toBe(30),
      (ensure) => ensure(30).toBeSoon().not.toBe(1),
      (ensure) => ensure(30).toBeSoon().as("the number").toBeEven(),
      (ensure) => ensure(30).toBeSoon().tap(() => undefined),
      (ensure) => ensure([30]).toBeSoon().prop(0).toBeEven(),
      (ensure) => ensure([30]).toBeSoon().map((n: number) => n + 1),
      (ensure) => ensure([30]).toBeSoon().each((item: any) => item.toBeEven()),
    ];
    for (const link of links) {
      const { step } = hosted();
      events.length = 0;
      const error = await failureOf(() =>
        step(async (ensure) => {
          await link(ensure);
          events.push("next line");
        })
      );
      expect(error.matcher).toBe("toBeSoon");
      expect(events.filter((event) => event === "next line")).toEqual([]);
    }
  });

  it("waits for a passing one before the next line", async () => {
    const { step, reported } = hosted();
    await step(async (ensure) => {
      const chain = await ensure(4).toBeSoon().toBeEven();
      events.push("next line");
      expect(chain.then).toBeUndefined();
    });
    expect(events).toEqual(["judged 4", "next line"]);
    expect(await reported()).toEqual([]);
  });

  it("throws what a later synchronous matcher fails with, at its call, once", async () => {
    const { step } = hosted();
    const error = await failureOf(() => step(async (ensure) => await ensure(3).toBeSoon().toBeEven()));
    expect(firstLine(error)).toBe("3 is not even");
  });

  it("waits for every verdict and rejects with the first failure in the chain's order", async () => {
    const { step, reported } = hosted();
    let caught: any;
    await step(async (ensure) => {
      caught = await failureOf(async () => await ensure(30).toBeSoon().toFailAtOnce().toBeEven());
      events.push("caught");
    });
    expect(caught.matcher).toBe("toBeSoon");
    expect(events).toEqual(["judged 30", "caught"]);
    expect(await reported()).toEqual([]);
  });

  it("leaves a chain that was branched from it to be tracked by itself", async () => {
    const { step } = hosted();
    const error = await failureOf(() =>
      step(async (ensure) => {
        const first = ensure(3).toBeSoon();
        first.toFailAtOnce();
        await first;
      })
    );
    expect(error.matcher).toBe("toFailAtOnce");
  });

  it("waits before `resolves` and `rejects`", async () => {
    const { step } = hosted();
    const error = await failureOf(() =>
      step(async (ensure) => await ensure(Promise.resolve(1)).toBeSoon().resolves.toBe(1))
    );
    expect(error.matcher).toBe("toBeSoon");
  });

  it("in ensure.all and ensure.soft, waits at the last link and lists each failure once", async () => {
    const { ensure, step } = hosted();
    const block = await failureOf(() =>
      ensure.all(async () => {
        await ensure(31).toBeSoon().toBeEven();
        events.push("next line");
      })
    );
    expect(block.failures.map(firstLine)).toEqual(["31 is not soon", "31 is not even"]);
    expect(events).toEqual(["judged 31", "next line"]);

    events.length = 0;
    const soft = await failureOf(() =>
      step(async (host) => {
        await host.soft(31).toBeSoon().toBeEven();
        events.push("next line");
      })
    );
    expect(soft.failures.map(firstLine)).toEqual(["31 is not soon", "31 is not even"]);
    expect(events).toEqual(["judged 31", "next line"]);
  });

  it("not awaited, still fails the step once", async () => {
    const { step } = hosted();
    const error = await failureOf(() => step((ensure) => void ensure(30).toBeSoon().toBeEven().toBe(30)));
    expect(error).toBeInstanceOf(EnsureError);
    expect(firstLine(error)).toBe("30 is not soon");
  });
});

describe("an asynchronous matcher nobody awaits", () => {
  it("still fails the step when it ends, once", async () => {
    const { step } = hosted();
    const error = await failureOf(() =>
      step((ensure) => {
        ensure(30).toBeSoon();
        events.push("next line");
      })
    );
    expect(firstLine(error)).toBe("30 is not soon");
    expect(events).toEqual(["next line", "judged 30"]);
  });
});

describe("awaiting where failures are collected", () => {
  it("in ensure.all: waits, lets the block go on, and lists the failure once", async () => {
    const { ensure, reported } = hosted();
    const error = await failureOf(() =>
      ensure.all(async () => {
        await ensure(30).toBeSoon();
        events.push("next line");
        await ensure.soft(40).toBeSoon();
        ensure(3).toBeEven();
      })
    );
    expect(error).toBeInstanceOf(EnsureAggregateError);
    expect(error.failures.map(firstLine)).toEqual([
      "30 is not soon",
      "40 is not soon",
      "3 is not even",
    ]);
    expect(events).toEqual(["judged 30", "next line", "judged 40"]);
    expect(await reported()).toEqual([]);
  });

  it("in ensure.all: a hard chain ends at its failed check", async () => {
    const { ensure } = hosted();
    const error = await failureOf(() =>
      ensure.all(async () => {
        const chain = await ensure(31).toBeSoon();
        chain.toBeEven();
        events.push(String(chain.value));
      })
    );
    expect(error.failures).toHaveLength(1);
    expect(events).toEqual(["judged 31"]);
  });

  it("a synchronous block that returns the chain is listed once, and is still tracked (AM5001)", async () => {
    const { ensure } = hosted();
    const error = await failureOf(() => ensure.all(() => ensure(30).toBeSoon()));
    expect(error.failures).toHaveLength(1);

    const forgotten = await failureOf(() =>
      runInStepScope(async () => {
        void ensure.all(() => ensure(3).toBeSoon());
      })
    );
    expect(forgotten.message).toContain("AM5001");
  });

  it("with ensure.soft in a step: the awaited failure is collected, not thrown, and listed once", async () => {
    const { step } = hosted();
    const error = await failureOf(() =>
      step(async (ensure) => {
        const chain = await ensure.soft(30).toBeSoon();
        chain.toBeEven().toBe(31);
        events.push("next line");
      })
    );
    expect(error).toBeInstanceOf(EnsureAggregateError);
    expect(error.failures).toHaveLength(2);
    expect(events).toEqual(["judged 30", "next line"]);
  });

  it("with ensure.soft outside a step there is nothing to collect in: the await rejects", async () => {
    const { ensure, reported } = hosted();
    const error = await failureOf(async () => await ensure.soft(30).toBeSoon());
    expect(error).toBeInstanceOf(EnsureError);
    expect(await reported()).toEqual([]);
  });
});

const passesLater: CustomMatcher = () => later(5);
const failsLater: CustomMatcher = async () => {
  await later(1);
  throw new EnsureError({ matcher: "failsLater", message: "failed later" });
};
const crashesLater: CustomMatcher = async () => {
  await later(1);
  throw new RangeError("the matcher broke");
};

/** Like `hosted`, with matchers for any subject. */
const hostedFor = () => {
  const tracked: Promise<unknown>[] = [];
  const ensure = extendEnsure({
    matchers: { passesLater, failsLater, crashesLater },
    track: (verdict) => tracked.push(verdict),
  }) as any;
  const step = (body: () => unknown) =>
    runInStepScope(async () => {
      await body();
      const outcomes = await Promise.allSettled(tracked.splice(0));
      const rejected = outcomes.find((outcome): outcome is PromiseRejectedResult => outcome.status === "rejected");
      if (rejected) {
        throw rejected.reason;
      }
    });
  return { ensure, step };
};

describe("a promise subject behind an asynchronous matcher", () => {
  it("is listened to as soon as `rejects` is reached", async () => {
    const { ensure, step } = hostedFor();
    await step(async () => {
      await ensure(Promise.reject(new Error("expected"))).passesLater().rejects.toThrow("expected");
      await ensure.soft(Promise.reject(new Error("expected"))).passesLater().rejects.toThrow("expected");
      await ensure(Promise.reject(new Error("expected"))).passesLater().not.rejects.toThrow("another");
    });
  });

  it("is listened to as soon as `resolves` is reached", async () => {
    const { ensure, step } = hostedFor();
    for (const make of [ensure, ensure.soft]) {
      const error = await failureOf(() =>
        step(() => make(Promise.reject(new Error("refused"))).passesLater().resolves.toBe(1))
      );
      expect(error.message).toContain("refused");
    }
  });

  it("is not left unheard when the matcher before it fails", async () => {
    const { ensure, step } = hostedFor();
    for (const view of ["rejects", "resolves"]) {
      const error = await failureOf(() =>
        step(() => {
          const chain = ensure(Promise.reject(new Error("refused"))).failsLater();
          return view === "rejects" ? chain.rejects.toThrow() : chain.resolves.toBe(1);
        })
      );
      expect(firstLine(error)).toBe("failed later");
    }
  });
});

/** Every message in a failure: its own, those it lists and its cause. */
const everything = (error: any): string =>
  [error?.message, ...(error?.failures ?? []).map((failure: any) => failure.message), error?.cause?.message].join("\n");

describe("a matcher that breaks among other verdicts", () => {
  it("rejects the await of a soft chain that ended, and the collected failure stays", async () => {
    const { ensure, step } = hostedFor();
    let caught: unknown;
    const error = await failureOf(() =>
      step(async () => {
        try {
          await ensure.soft(null).crashesLater().prop("x");
        } catch (thrown) {
          caught = thrown;
          throw thrown;
        }
      })
    );
    expect(caught).toBeInstanceOf(RangeError);
    expect(error.cause).toBeInstanceOf(RangeError);
    // The navigation failure was collected before the await; the step lists what it threw after it.
    expect(error.failures.map((failure: any) => failure.kind)).toEqual(["assertion", "error"]);
  });

  it("is not hidden by an assertion failure before it", async () => {
    for (const soft of [false, true]) {
      const { ensure, step } = hostedFor();
      let caught: unknown;
      await failureOf(() =>
        step(async () => {
          try {
            await (soft ? ensure.soft : ensure)(1).failsLater().crashesLater();
          } catch (thrown) {
            caught = thrown;
            throw thrown;
          }
        })
      );
      expect(everything(caught)).toContain("the matcher broke");
      if (!soft) {
        // Nothing else holds the hard chain's assertion failure, so it is listed with the crash.
        expect(everything(caught)).toContain("failed later");
      }
    }
  });

  it("rejects `rejects` and `resolves` too", async () => {
    for (const view of ["rejects", "resolves"]) {
      const { ensure, step } = hostedFor();
      let caught: unknown;
      await failureOf(() =>
        step(async () => {
          const chain = ensure.soft(Promise.resolve(1)).crashesLater();
          try {
            await (view === "rejects" ? chain.rejects.toThrow() : chain.resolves.toBe(1));
          } catch (thrown) {
            caught = thrown;
          }
          ensure.soft(1).toBe(2);
        })
      );
      expect(caught).toBeInstanceOf(RangeError);
    }
  });
});

describe("an ensure.all block that returns a chain still waiting", () => {
  const ways: [string, (ensure: any) => unknown][] = [
    ["a failed check", (ensure) => ensure(1).passesLater().toBe(2)],
    ["a failed navigation", (ensure) => ensure(1).passesLater().prop("x")],
    ["a failed check of a soft chain", (ensure) => ensure.soft(1).passesLater().toBe(2)],
    ["a failed navigation of a soft chain", (ensure) => ensure.soft(1).passesLater().prop("x")],
    ["a failed navigation, negated after", (ensure) => ensure(1).passesLater().prop("x").not],
  ];

  it.each(ways)("and was not awaited fails the step with AM5001: %s", async (_, chain) => {
    const { ensure, step } = hostedFor();
    const error = await failureOf(() =>
      step(() => {
        void ensure.all(() => chain(ensure));
      })
    );
    expect(error.message).toContain("AM5001");
  });

  it.each(ways)("rejects the await of an async callback that returns it: %s", async (_, chain) => {
    const { ensure, step } = hostedFor();
    const error = await failureOf(() => step(() => ensure.all(async () => chain(ensure))));
    expect(error).toBeInstanceOf(EnsureAggregateError);
    expect(error.failures).toHaveLength(1);
  });
});
