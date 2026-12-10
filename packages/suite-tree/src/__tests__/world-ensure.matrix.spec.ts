import { EnsureAggregateError, EnsureError, ensure as importedEnsure } from "@autometa/assertions";
import { clearSecrets } from "@autometa/env";
import { runInStepScope } from "@autometa/executor";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { defineFacet, defineMatcher, defineSuite, getRegistry, readNode, resetRegistry } from "../index";
import { createTreeEnvironment } from "../executor";
import type { HookRegistration, NodeMeta, StepRegistration } from "../registry";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * The matrix: every way of asserting against every way a failure is collected. Five rounds of review each found one
 * more cell, so each pair is a case here. For a pair, whatever the mode collects is reported, in the order the calls were
 * made, with every failure of it, and nothing is left as an unhandled rejection.
 *
 * Modes: a hard node, a soft node, `ensure.soft(...)` in a hard node, `ensure.all` (a synchronous callback and an
 * asynchronous one), and an `ensure.all` block a soft node's step opens itself (the innermost scope).
 * Kinds: a synchronous built-in matcher, a synchronous node matcher, an asynchronous node matcher, `resolves`,
 * `ensure.eventually`, and a facet.
 */

const toBeEven = defineMatcher({ check: (actual: number) => ({ pass: actual % 2 === 0 }) });
const toBeSoon = defineMatcher({ check: async (actual: number) => ({ pass: actual < 10 }) });
// A facet built on the imported `ensure`: it collects in a block, and throws where nothing collects.
const till = defineFacet(() => ({ isClosed: (open: number): void => void importedEnsure(open).toBe(-1) }));
const matchers = { toBeEven, toBeSoon };
const hard = { assertions: { matchers, facets: { till } } };
const softNode = { assertions: { mode: "soft", matchers, facets: { till } } };

/** What the cases call: `check` makes a chain (hard or soft), `eventually` its polling form. */
interface Api {
  readonly check: (subject: unknown) => any;
  readonly eventually: (producer: () => unknown) => any;
}

/** One failure of a kind. `value` is the received value, so a failure says which call it was. */
interface Kind {
  readonly name: string;
  /** Whether it can run in a block with a synchronous callback (it does not need `await`). */
  readonly sync: boolean;
  readonly run: (api: Api, value: number) => unknown;
}

const kinds: readonly Kind[] = [
  { name: "built-in", sync: true, run: (api, value) => api.check(value).toBe(-1) },
  { name: "custom", sync: true, run: (api, value) => api.check(value).toBeEven() },
  { name: "async custom", sync: true, run: (api, value) => api.check(value).toBeSoon() },
  { name: "resolves", sync: false, run: async (api, value) => api.check(Promise.resolve(value)).resolves.toBe(-1) },
  { name: "eventually", sync: false, run: async (api, value) => api.eventually(() => value).toBe(-1) },
];

// Odd values that are not below ten, so every kind fails on them.
const FIRST = 101;
const SECOND = 203;

interface Built {
  readonly steps: readonly { readonly handler: (world: unknown, ...args: unknown[]) => unknown }[];
}
const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);
const build = (node: unknown): Built => {
  const meta = readNode(node) as NodeMeta;
  const registrations = getRegistry().registrations;
  return createTreeEnvironment({
    feature: { name: "Feature", tags: [], uri: "features/test.feature" },
    node: meta.path,
    chain: chainOf(meta),
    steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
    hooks: registrations.filter((entry) => entry.kind === "hook") as HookRegistration[],
  }) as unknown as Built;
};
const failure = async (run: () => unknown): Promise<any> => {
  try {
    await run();
  } catch (error) {
    return error;
  }
  return undefined;
};
const inStep = (body: (world: Record<string, any>) => unknown, declaration: object): Promise<unknown> => {
  resetRegistry();
  const root = defineSuite(declaration);
  root.Given("a check", body as never);
  return runInStepScope(async () => build(root).steps[0]?.handler({}));
};

const actualsOf = (error: any): unknown[] => error.failures.map((entry: { error: { actual?: unknown } }) => entry.error.actual);

const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => unhandled.push(reason);
beforeEach(() => {
  resetRegistry();
  clearSecrets();
  process.on("unhandledRejection", onUnhandled);
});
afterEach(async () => {
  await new Promise((resolve) => setTimeout(resolve, 5));
  process.off("unhandledRejection", onUnhandled);
  expect(unhandled).toEqual([]);
  unhandled.length = 0;
  clearSecrets();
});

const pairs = kinds.flatMap((first) => kinds.map((second) => [first, second] as const));
const label = ([first, second]: readonly [Kind, Kind]) => `${first.name}, then ${second.name}`;

describe("a hard node: the first failure ends the step", () => {
  for (const kind of kinds) {
    it(`${kind.name}: fails the step with an EnsureError`, async () => {
      const error = await failure(() =>
        inStep(async ({ ensure }) => {
          await kind.run({ check: ensure, eventually: (producer) => ensure.eventually(producer, { attempts: 1 }) }, FIRST);
        }, hard)
      );
      expect(error).toBeInstanceOf(EnsureError);
      expect(error.actual).toBe(FIRST);
    });
  }

  for (const pair of pairs) {
    it(`${label(pair)}: one of the two failures is reported, as an EnsureError`, async () => {
      const error = await failure(() =>
        inStep(async ({ ensure }) => {
          const api = { check: ensure, eventually: (producer: () => unknown) => ensure.eventually(producer, { attempts: 1 }) };
          await pair[0].run(api, FIRST);
          await pair[1].run(api, SECOND);
        }, hard)
      );
      expect(error).toBeInstanceOf(EnsureError);
      expect([FIRST, SECOND]).toContain(error.actual);
    });
  }

  it("a passing check of every kind reports nothing", async () => {
    await inStep(async ({ ensure }) => {
      ensure(2).toBe(2);
      ensure(2).toBeEven();
      ensure(3).toBeSoon();
      await ensure(Promise.resolve(2)).resolves.toBe(2);
      await ensure.eventually(() => 2, { attempts: 1 }).toBe(2);
      ensure.till.isClosed(-1);
    }, hard);
  });
});

/** Modes that collect: every failure of a pair is in the aggregate, in the order the calls were made. */
const collecting: readonly {
  readonly mode: string;
  readonly declaration: object;
  /** Runs both calls the way the mode does, and gives back what the step fails with (or what the block threw). */
  readonly run: (first: Kind, second: Kind) => Promise<any>;
  readonly skip?: (kind: Kind) => boolean;
}[] = [
  {
    mode: "a soft node",
    declaration: softNode,
    run: (first, second) =>
      failure(() =>
        inStep(async ({ ensure }) => {
          const api = { check: ensure, eventually: (producer: () => unknown) => ensure.eventually(producer, { attempts: 1 }) };
          await first.run(api, FIRST);
          await second.run(api, SECOND);
        }, softNode)
      ),
  },
  {
    mode: "ensure.soft in a hard node",
    declaration: hard,
    run: (first, second) =>
      failure(() =>
        inStep(async ({ ensure }) => {
          const api = { check: ensure.soft, eventually: (producer: () => unknown) => ensure.soft.eventually(producer, { attempts: 1 }) };
          await first.run(api, FIRST);
          await second.run(api, SECOND);
        }, hard)
      ),
  },
  {
    mode: "an ensure.all block, async callback",
    declaration: hard,
    run: (first, second) =>
      failure(() =>
        inStep(async ({ ensure }) => {
          const api = { check: ensure, eventually: (producer: () => unknown) => ensure.eventually(producer, { attempts: 1 }) };
          await ensure.all(async () => {
            await first.run(api, FIRST);
            await second.run(api, SECOND);
          });
        }, hard)
      ),
  },
  {
    mode: "an ensure.all block, async callback, in a soft node",
    declaration: softNode,
    run: (first, second) =>
      failure(() =>
        inStep(async ({ ensure }) => {
          const api = { check: ensure, eventually: (producer: () => unknown) => ensure.eventually(producer, { attempts: 1 }) };
          await ensure.all(async () => {
            await first.run(api, FIRST);
            await second.run(api, SECOND);
          });
        }, softNode)
      ),
  },
  {
    mode: "an ensure.all block, synchronous callback",
    declaration: hard,
    skip: (kind) => !kind.sync,
    run: (first, second) =>
      failure(() =>
        inStep(async ({ ensure }) => {
          const api = { check: ensure, eventually: (producer: () => unknown) => ensure.eventually(producer, { attempts: 1 }) };
          await ensure.all(() => {
            first.run(api, FIRST);
            second.run(api, SECOND);
          });
        }, hard)
      ),
  },
  {
    mode: "an ensure.all block a soft node's step opens (insideAll), caught by the step",
    declaration: softNode,
    run: async (first, second) => {
      let caught: any;
      const error = await failure(() =>
        inStep(async ({ ensure }) => {
          const api = { check: ensure, eventually: (producer: () => unknown) => ensure.eventually(producer, { attempts: 1 }) };
          try {
            await ensure.all(async () => {
              await first.run(api, FIRST);
              await second.run(api, SECOND);
            });
          } catch (thrown) {
            caught = thrown;
          }
        }, softNode)
      );
      // The block is the innermost scope: it holds the failures, and the step, which caught them, passes.
      expect(error).toBeUndefined();
      return caught;
    },
  },
];

for (const { mode, run, skip } of collecting) {
  describe(`${mode}: every failure is collected, in call order`, () => {
    for (const pair of pairs.filter(([first, second]) => !skip?.(first) && !skip?.(second))) {
      it(label(pair), async () => {
        const error = await run(pair[0], pair[1]);
        expect(error).toBeInstanceOf(EnsureAggregateError);
        expect(actualsOf(error)).toEqual([FIRST, SECOND]);
      });
    }

    it("a passing check of every kind records nothing, and one failure of each kind is the whole list", async () => {
      const [passes] = [kinds];
      expect(passes).toHaveLength(kinds.length);
      for (const kind of kinds.filter((candidate) => !skip?.(candidate))) {
        const error = await run(kind, { ...kind, run: () => undefined });
        expect(error).toBeInstanceOf(EnsureAggregateError);
        expect(actualsOf(error)).toEqual([FIRST]);
      }
    });
  });
}

/**
 * A matcher that crashes (a non-assertion error, not a failed check). Every mode reports the crash as it is, and leaves no
 * unhandled rejection, including when the step awaits other work after the call.
 */
describe("a crashing matcher: every mode reports the crash and leaves nothing unhandled", () => {
  const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const crashes = defineMatcher({
    check: async (_actual: number) => {
      throw new TypeError("the matcher crashed");
    },
  });
  const crashing = { assertions: { matchers: { toCrash: crashes } } };
  const crashingSoft = { assertions: { mode: "soft", matchers: { toCrash: crashes } } };

  const modes: readonly {
    readonly mode: string;
    readonly declaration: object;
    readonly body: (ensure: any) => Promise<void>;
  }[] = [
    {
      mode: "a hard node",
      declaration: crashing,
      body: async (ensure) => {
        ensure(FIRST).toCrash();
        await later(20);
      },
    },
    {
      mode: "a soft node",
      declaration: crashingSoft,
      body: async (ensure) => {
        ensure(FIRST).toCrash();
        await later(20);
      },
    },
    {
      mode: "ensure.soft in a hard node",
      declaration: crashing,
      body: async (ensure) => {
        ensure.soft(FIRST).toCrash();
        await later(20);
      },
    },
    {
      mode: "an ensure.all block, async callback",
      declaration: crashing,
      body: async (ensure) => {
        await ensure.all(async () => {
          ensure(FIRST).toCrash();
          await later(20);
        });
      },
    },
    {
      mode: "an ensure.all block, async callback, in a soft node",
      declaration: crashingSoft,
      body: async (ensure) => {
        await ensure.all(async () => {
          ensure(FIRST).toCrash();
          await later(20);
        });
      },
    },
  ];

  for (const { mode, declaration, body } of modes) {
    it(`${mode}: the step fails with the crash, and nothing is unhandled`, async () => {
      const error = await failure(() => inStep(({ ensure }) => body(ensure), declaration));
      expect(error).toBeInstanceOf(TypeError);
      expect(error.message).toBe("the matcher crashed");
    });
  }
});

describe("a facet", () => {
  // The facet fails like the imported `ensure` does: collected in a block, thrown where nothing collects.
  it("in a hard node fails the step with its error", async () => {
    const error = await failure(() => inStep(({ ensure }) => ensure.till.isClosed(FIRST), hard));
    expect(error).toBeInstanceOf(EnsureError);
    expect(error.actual).toBe(FIRST);
  });

  it("in a soft node ends the step, and is listed with what was collected before it", async () => {
    const error = await failure(() =>
      inStep(async ({ ensure }) => {
        ensure(FIRST).toBe(-1);
        await kinds[2]?.run({ check: ensure, eventually: () => undefined }, SECOND);
        ensure.till.isClosed(FIRST + SECOND);
      }, softNode)
    );
    expect(error).toBeInstanceOf(EnsureAggregateError);
    expect(actualsOf(error)).toEqual([FIRST, SECOND, FIRST + SECOND]);
  });

  it("in an ensure.all block is collected with the block's other failures", async () => {
    for (const declaration of [hard, softNode]) {
      const error = await failure(() =>
        inStep(async ({ ensure }) => {
          await ensure.all(async () => {
            ensure(FIRST).toBe(-1);
            ensure.till.isClosed(SECOND);
            ensure(SECOND).toBeSoon();
          });
        }, declaration)
      );
      expect(error).toBeInstanceOf(EnsureAggregateError);
      expect(actualsOf(error)).toEqual([FIRST, SECOND, SECOND]);
    }
  });

  it("with ensure.soft in a hard node ends the step and is listed with the soft failures before it", async () => {
    const error = await failure(() =>
      inStep(({ ensure }) => {
        ensure.soft(FIRST).toBeSoon();
        ensure.till.isClosed(SECOND);
      }, hard)
    );
    expect(error).toBeInstanceOf(EnsureAggregateError);
    expect(actualsOf(error)).toEqual([FIRST, SECOND]);
  });
});

/**
 * `.value` after a passing check: every mode, every kind that returns a chain with a `.value` by design. The value read is
 * the subject, awaited where the kind is asynchronous (`resolves` gives the resolved value). `ensure.eventually` and the
 * engine's `ensure.soft` have no `.value` by design (documented in `reference/assertions.md`), so they are not read here.
 */
const PASSING = 4;
interface Reading {
  readonly name: string;
  readonly sync: boolean;
  readonly read: (api: Api, subject: number) => unknown;
}
const readings: readonly Reading[] = [
  { name: "built-in", sync: true, read: (api, subject) => api.check(subject).toBe(subject).value },
  { name: "custom", sync: true, read: (api, subject) => api.check(subject).toBeEven().value },
  { name: "async custom", sync: true, read: (api, subject) => api.check(subject).toBeSoon().value },
  {
    name: "resolves",
    sync: false,
    read: async (api, subject) => (await api.check(Promise.resolve(subject)).resolves.toBe(subject)).value,
  },
];

const apiOf = (ensure: any): Api => ({
  check: ensure,
  eventually: (producer: () => unknown) => ensure.eventually(producer, { attempts: 1 }),
});

const valueModes: readonly {
  readonly mode: string;
  readonly declaration: object;
  /** Whether the mode runs its block without `await`, so only synchronous readings can run in it. */
  readonly syncBlock?: boolean;
  readonly body: (ensure: any, reading: Reading, seen: unknown[]) => Promise<void>;
}[] = [
  {
    mode: "a hard node",
    declaration: hard,
    body: async (ensure, reading, seen) => {
      seen.push(await reading.read(apiOf(ensure), PASSING));
    },
  },
  {
    mode: "a soft node",
    declaration: softNode,
    body: async (ensure, reading, seen) => {
      seen.push(await reading.read(apiOf(ensure), PASSING));
    },
  },
  {
    mode: "an ensure.all block, async callback",
    declaration: hard,
    body: async (ensure, reading, seen) => {
      await ensure.all(async () => {
        seen.push(await reading.read(apiOf(ensure), PASSING));
      });
    },
  },
  {
    mode: "an ensure.all block, async callback, in a soft node",
    declaration: softNode,
    body: async (ensure, reading, seen) => {
      await ensure.all(async () => {
        seen.push(await reading.read(apiOf(ensure), PASSING));
      });
    },
  },
  {
    mode: "an ensure.all block, synchronous callback",
    declaration: hard,
    syncBlock: true,
    body: async (ensure, reading, seen) => {
      await ensure.all(() => {
        seen.push(reading.read(apiOf(ensure), PASSING));
      });
    },
  },
];

describe(".value after a passing check is the subject, in every mode and kind", () => {
  for (const { mode, declaration, syncBlock, body } of valueModes) {
    for (const reading of readings.filter((candidate) => !syncBlock || candidate.sync)) {
      it(`${mode}: ${reading.name}`, async () => {
        const seen: unknown[] = [];
        const error = await failure(() => inStep(({ ensure }) => body(ensure, reading, seen), declaration));
        expect(error).toBeUndefined();
        expect(seen).toEqual([PASSING]);
      });
    }
  }
});

/**
 * An async view (`resolves`, `rejects`) used without `await`: the step does not wait for it, the host tracks it, and no
 * promise the world made may be left unobserved (the `afterEach` above fails on any unhandled rejection). Each case lets the
 * step run 20 ms past the call before it ends. A forgotten `await` fails the step with `UnawaitedAssertionError` (AM5001),
 * which names the view and its state; a matcher that crashes (not a failed check) is its cause.
 */
describe("an unawaited async view: the step reports it, and nothing is unhandled", () => {
  const pause = () => new Promise((resolve) => setTimeout(resolve, 20));
  const crashes = defineMatcher({
    check: (_actual: number) => {
      throw new TypeError("the matcher crashed");
    },
  });
  const crashing = { assertions: { matchers: { toCrash: crashes } } };
  const crashingSoft = { assertions: { mode: "soft", matchers: { toCrash: crashes } } };

  const modes: readonly { readonly mode: string; readonly declaration: object; readonly crashDeclaration: object }[] = [
    { mode: "a hard node", declaration: hard, crashDeclaration: crashing },
    { mode: "a soft node", declaration: softNode, crashDeclaration: crashingSoft },
  ];

  for (const { mode, declaration } of modes) {
    it(`${mode}: a failing resolves that is not awaited`, async () => {
      const error = await failure(() =>
        inStep(async ({ ensure }) => {
          ensure(Promise.resolve(FIRST)).resolves.toBe(-1);
          await pause();
        }, declaration)
      );
      // The world does not touch the engine's promises, so a soft node reports it as the engine does: AM5001.
      expect(error?.code).toBe("AM5001");
      expect(error.unawaited).toHaveLength(1);
      // A hard chain's view rejects; a soft node's collects the failure and settles, so it reads "passed".
      expect(error.unawaited[0].state).toBe(declaration === hard ? "failed" : "passed");
    });

    it(`${mode}: a failing rejects that is not awaited`, async () => {
      const error = await failure(() =>
        inStep(async ({ ensure }) => {
          ensure(Promise.resolve(FIRST)).rejects.toThrow();
          await pause();
        }, declaration)
      );
      expect(error?.code).toBe("AM5001");
      expect(error.unawaited[0].state).toBe(declaration === hard ? "failed" : "passed");
    });
  }

  for (const { mode, crashDeclaration } of modes) {
    it(`${mode}: a crash under resolves that is not awaited is the step's failure`, async () => {
      const error = await failure(() =>
        inStep(async ({ ensure }) => {
          ensure(Promise.resolve(FIRST)).resolves.toCrash();
          await pause();
        }, crashDeclaration)
      );
      // The crash is the failure: either the step throws it, or the step ends with the unawaited view that crashed.
      if (error?.code === "AM5001") {
        expect(error.unawaited[0].failure).toBe("the matcher crashed");
      } else {
        expect(error).toBeInstanceOf(TypeError);
        expect(error.message).toBe("the matcher crashed");
      }
    });
  }
});
