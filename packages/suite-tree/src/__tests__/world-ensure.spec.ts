import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { EnsureAggregateError, EnsureError, UnawaitedAssertionError, ensure as importedEnsure } from "@autometa/assertions";
import { clearSecrets, defineEnv, e } from "@autometa/env";
import { runInStepScope } from "@autometa/executor";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SuiteTreeError, defineFacet, defineMatcher, defineStepPack, defineSuite, getRegistry, readNode, resetRegistry } from "../index";
import type { Narrowing } from "../index";
import { createTreeEnvironment } from "../executor";
import type { EnvContext, HookRegistration, NodeMeta, StepRegistration } from "../registry";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * The world's `ensure` and `is` are the engine of `@autometa/assertions`, extended with the node's matchers and the
 * node's assertion mode (D-23, D-28). These cases pin what a step meets: the whole chain, one error class and one
 * failure format, and the node's own additions on top.
 */

const toBeEven = defineMatcher({ check: (actual: number) => ({ pass: actual % 2 === 0 }) });
const toBeSoon = defineMatcher({ check: async (actual: number) => ({ pass: actual < 10 }) });
const toBeInRange = defineMatcher({ check: (actual: number, low: number, high: number) => ({ pass: actual >= low && actual <= high }) });

interface Built {
  readonly steps: readonly { readonly handler: (world: unknown, ...args: unknown[]) => unknown }[];
  readonly hooks: readonly { readonly handler: (context: { world: unknown }) => unknown }[];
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
  throw new Error("expected a failure");
};

/** Runs one step the way the executor does: inside a step scope, so soft failures are collected and reported at its end. */
const inStep = (body: (world: Record<string, any>) => unknown, declaration: object = {}): Promise<unknown> => {
  resetRegistry();
  const root = defineSuite(declaration);
  root.Given("a check", body as never);
  return runInStepScope(async () => build(root).steps[0]?.handler({}));
};

let dir: string;
beforeEach(() => {
  seen.length = 0;
  resetRegistry();
  clearSecrets();
  dir = mkdtempSync(join(tmpdir(), "tree-ensure-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  clearSecrets();
});

describe("the world's ensure is the assertions engine", () => {
  it("has `.not`", async () => {
    await inStep(({ ensure }) => {
      ensure(1).not.toBe(2);
      ensure({ a: 1 }).not.toEqual({ a: 2 });
      ensure(1).not.not.toBe(1);
    });
    const error = await failure(() => inStep(({ ensure }) => ensure(1).not.toBe(1)));
    expect(error).toBeInstanceOf(EnsureError);
  });

  it("has the built-in matchers, not just `toBe` and `toEqual`", async () => {
    await inStep(({ ensure }) => {
      ensure(2).toBeGreaterThan(1);
      ensure(2).toBeLessThanOrEqual(2);
      ensure("latte").toStartWith("la");
      ensure([1, 2, 3]).toHaveLength(3);
      ensure({ a: 1, b: 2 }).toMatchObject({ a: 1 });
      ensure(null).toBeNull();
    });
    const error = await failure(() => inStep(({ ensure }) => ensure(1).toBeGreaterThan(2)));
    expect(error).toBeInstanceOf(EnsureError);
    expect(error.matcher).toBe("toBeGreaterThan");
  });

  it("has `ensure.soft`, which collects and fails the step when it ends", async () => {
    const error = await failure(() =>
      inStep(({ ensure }) => {
        ensure.soft(1).toBe(2);
        ensure.soft("a").toBe("b");
      })
    );
    expect(error).toBeInstanceOf(EnsureAggregateError);
    expect(error.failures).toHaveLength(2);
  });

  it("has `ensure.all`, which collects a block and fails with every failure", async () => {
    const error = await failure(() =>
      inStep(({ ensure }) =>
        ensure.all(() => {
          ensure(1).toBe(2);
          ensure(3).toBeGreaterThan(5);
        })
      )
    );
    expect(error).toBeInstanceOf(EnsureAggregateError);
    expect(error.failures.map((entry: { matcher: string }) => entry.matcher)).toEqual(["toBe", "toBeGreaterThan"]);
  });

  it("has `ensure.eventually`", async () => {
    let calls = 0;
    await inStep(async ({ ensure }) => {
      await ensure.eventually(() => ++calls, { timeout: 500, interval: 5 }).toBeGreaterThan(2);
    });
    expect(calls).toBeGreaterThan(2);
  });

  it("has `resolves` and `rejects`", async () => {
    await inStep(async ({ ensure }) => {
      await ensure(Promise.resolve(3)).resolves.toBe(3);
      await ensure(Promise.reject(new Error("no"))).rejects.toThrow("no");
    });
  });

  it("has the table matchers, which read the step's table", async () => {
    const table = {
      raw: () => [["drink", "shots"], ["Latte", "2"], ["Mocha", "1"]],
      hashes: () => [{ drink: "Latte", shots: "2" }, { drink: "Mocha", shots: "1" }],
    };
    await inStep(({ ensure }) => {
      ensure([{ drink: "Latte", shots: 2 }, { drink: "Mocha", shots: 1 }]).toMatchTable(table);
      ensure([{ drink: "Mocha", shots: 1 }, { drink: "Latte", shots: 2 }]).toMatchTableInAnyOrder(table);
      ensure([{ drink: "Latte", shots: 3 }]).not.toMatchTable(table);
    });
    const error = await failure(() => inStep(({ ensure }) => ensure([{ drink: "Latte", shots: 3 }]).toMatchTable(table)));
    expect(error).toBeInstanceOf(EnsureError);
    expect(error.matcher).toBe("toMatchTable");
  });

  it("fails with the assertions package's error, with its diff", async () => {
    const error = await failure(() => inStep(({ ensure }) => ensure({ a: 1, b: [1, 2] }).toEqual({ a: 1, b: [1, 3] })));
    expect(error).toBeInstanceOf(EnsureError);
    expect(error.name).toBe("EnsureError");
    expect(error.message).toContain("Expected");
    expect(error.message).toContain("Received");
    expect(error.matcher).toBe("toEqual");
  });

  it("fails with the very class the imported `ensure` fails with", async () => {
    const imported = await failure(() => importedEnsure(1).toBe(2));
    const world = await failure(() => inStep(({ ensure }) => ensure(1).toBe(2)));
    expect(world.constructor).toBe(imported.constructor);
    expect(world.message).toBe(imported.message);
  });

  it("gives `is` the matcher values of the assertions package", async () => {
    await inStep(({ ensure, is }) => {
      ensure({ id: "ord_1", total: 4.501, items: [{ drink: "Flat White" }] }).toEqual({
        id: is.stringMatching(/^ord_/),
        total: is.closeTo(4.5, 2),
        items: is.arrayContaining([is.objectContaining({ drink: "Flat White" })]),
      });
      ensure({ a: 1, b: 2 }).toMatchObject({ a: is.any(Number) });
    });
    const error = await failure(() => inStep(({ ensure, is }) => ensure({ id: "x" }).toEqual({ id: is.stringMatching(/^ord_/) })));
    expect(error).toBeInstanceOf(EnsureError);
  });

  it("compares keys the way the assertions package does: an `undefined` property is absent for `toEqual`, present for `toStrictEqual`", async () => {
    await inStep(({ ensure }) => {
      ensure({ a: 1 }).toEqual({ a: 1, b: undefined });
      ensure({ a: 1, b: undefined }).toEqual({ a: 1 });
    });
    const error = await failure(() => inStep(({ ensure }) => ensure({ a: 1 }).toStrictEqual({ a: 1, b: undefined })));
    expect(error).toBeInstanceOf(EnsureError);
  });
});

describe("the node's matchers on the world's ensure", () => {
  it("are chain methods, with `.not`", async () => {
    await inStep(
      ({ ensure }) => {
        ensure(4).toBeEven();
        ensure(3).not.toBeEven();
        ensure(5).toBeInRange(1, 9);
      },
      { assertions: { matchers: { toBeEven, toBeInRange } } }
    );
    const declaration = { assertions: { matchers: { toBeEven } } };
    const failing = await failure(() => inStep(({ ensure }) => ensure(3).toBeEven(), declaration));
    expect(failing).toBeInstanceOf(EnsureError);
    expect(failing.matcher).toBe("toBeEven");
    expect(failing.message).toContain("toBeEven");
    const negated = await failure(() => inStep(({ ensure }) => ensure(4).not.toBeEven(), declaration));
    expect(negated).toBeInstanceOf(EnsureError);
    expect(negated.message).toContain("not");
  });

  it("chain with the built-in matchers", async () => {
    await inStep(({ ensure }) => ensure(4).toBeEven().toBeGreaterThan(3).not.toBe(5), { assertions: { matchers: { toBeEven } } });
    const error = await failure(() =>
      inStep(({ ensure }) => ensure(4).toBeGreaterThan(3).toBeEven().toBeGreaterThan(10), { assertions: { matchers: { toBeEven } } })
    );
    expect(error.matcher).toBe("toBeGreaterThan");
  });

  it("are inherited down the node chain, a group seeing its root's", async () => {
    const root = defineSuite({ assertions: { matchers: { toBeEven } } });
    const cafe = root.group("cafe", { assertions: { matchers: { toBeInRange } } });
    cafe.Given("a check", ({ ensure }: any) => {
      ensure(4).toBeEven();
      ensure(4).toBeInRange(1, 9);
    });
    cafe.Given("a failing check", ({ ensure }: any) => ensure(3).toBeEven());
    root.Given("a root check", ({ ensure }: any) => ensure(3).toBeInRange(1, 9));
    const { steps } = build(cafe);
    await steps[0]?.handler({});
    expect(await failure(() => steps[1]?.handler({}))).toBeInstanceOf(EnsureError);
    // The root does not see its group's matcher.
    expect((await failure(() => steps[2]?.handler({}))).message).toContain("toBeInRange");
  });

  it("are collected by `ensure.soft` and `ensure.all`", async () => {
    const declaration = { assertions: { matchers: { toBeEven } } };
    const soft = await failure(() =>
      inStep(({ ensure }) => {
        ensure.soft(3).toBeEven();
        ensure.soft(5).toBeEven();
        ensure.soft(4).toBeEven();
      }, declaration)
    );
    expect(soft).toBeInstanceOf(EnsureAggregateError);
    expect(soft.failures).toHaveLength(2);
    const all = await failure(() =>
      inStep(({ ensure }) =>
        ensure.all(() => {
          ensure(3).toBeEven();
          ensure(1).toBe(2);
        }), declaration)
    );
    expect(all).toBeInstanceOf(EnsureAggregateError);
    expect(all.failures.map((entry: { matcher: string }) => entry.matcher)).toEqual(["toBeEven", "toBe"]);
  });

  it("wait for an asynchronous matcher before the step ends, and fail the step with the assertions' error", async () => {
    const declaration = { assertions: { matchers: { toBeSoon } } };
    await inStep(({ ensure }) => ensure(3).toBeSoon(), declaration);
    const error = await failure(() => inStep(({ ensure }) => ensure(30).toBeSoon(), declaration));
    expect(error).toBeInstanceOf(EnsureError);
    expect(error.matcher).toBe("toBeSoon");
  });

  it("are on `is`, as values at any depth, with the built-in values beside them", async () => {
    const declaration = { assertions: { matchers: { toBeEven, toBeInRange } } };
    await inStep(
      ({ ensure, is }) =>
        ensure({ rows: [{ n: 2, id: "a1" }, { n: 4, id: "b2" }] }).toEqual({
          rows: [{ n: is.toBeEven(), id: is.stringMatching(/\d/) }, { n: is.toBeInRange(3, 5), id: is.any(String) }],
        }),
      declaration
    );
    const odd = await failure(() =>
      inStep(({ ensure, is }) => ensure({ rows: [{ n: 2 }, { n: 3 }] }).toEqual({ rows: [{ n: is.toBeEven() }, { n: is.toBeEven() }] }), declaration)
    );
    expect(odd).toBeInstanceOf(EnsureError);
    expect(odd.message).toContain("toBeEven()");
    const arguments_ = await failure(() => inStep(({ ensure, is }) => ensure(9).toEqual(is.toBeInRange(3, 5)), declaration));
    expect(arguments_.message).toContain("toBeInRange(3, 5)");
  });

  it("are values inside `toMatchObject`, `toContainEqual` and `is.not`-style nesting", async () => {
    await inStep(
      ({ ensure, is }) => {
        ensure({ n: 2, m: 1 }).toMatchObject({ n: is.toBeEven() });
        ensure([{ n: 1 }, { n: 2 }]).toContainEqual({ n: is.toBeEven() });
      },
      { assertions: { matchers: { toBeEven } } }
    );
  });

  it("refuse an asynchronous matcher inside `toEqual`, with AM2500's family", async () => {
    const error = await failure(() => inStep(({ ensure, is }) => ensure(1).toEqual(is.toBeSoon()), { assertions: { matchers: { toBeSoon } } }));
    expect(error).toBeInstanceOf(SuiteTreeError);
    expect(error.message).toContain("asynchronous");
  });

  it("keep the facets the node declares", async () => {
    const received: unknown[] = [];
    await inStep(({ ensure }) => received.push(ensure.status.is(200)), { assertions: { facets: { status: defineFacet(() => ({ is: (code: number) => code })) } } });
    expect(received).toEqual([200]);
  });
});

describe("a node's assertion mode on the world's ensure", () => {
  it("makes a soft node collect every failure and fail the step when it ends, with the assertions' aggregate", async () => {
    const root = defineSuite({ assertions: { mode: "soft" } });
    root.Given("one failure", ({ ensure }: any) => ensure(1).toBe(2));
    root.Given("two failures", ({ ensure }: any) => {
      ensure(1).toBe(2);
      ensure("a").toBe("b");
      ensure(5).toBeGreaterThan(1);
    });
    root.Given("no failure", ({ ensure }: any) => {
      ensure(1).toBe(1);
    });
    const { steps } = build(root);
    const one = await failure(() => steps[0]?.handler({}));
    expect(one).toBeInstanceOf(EnsureAggregateError);
    expect(one.failures).toHaveLength(1);
    const two = await failure(() => steps[1]?.handler({}));
    expect(two).toBeInstanceOf(EnsureAggregateError);
    expect(two.failures).toHaveLength(2);
    await expect(steps[2]?.handler({})).resolves.toBeUndefined();
  });

  it("is inherited by the node's groups, and a group may go back to hard", async () => {
    const root = defineSuite({ assertions: { mode: "soft" } });
    const child = root.group("child", {});
    const hard = root.group("hard", { assertions: { mode: "hard" } });
    child.Given("two failures", ({ ensure }: any) => {
      ensure(1).toBe(2);
      ensure(1).toBe(3);
    });
    hard.Given("two failures", ({ ensure }: any) => {
      ensure(1).toBe(2);
      ensure(1).toBe(3);
    });
    const soft = await failure(() => build(child).steps[0]?.handler({}));
    expect(soft).toBeInstanceOf(EnsureAggregateError);
    expect(soft.failures).toHaveLength(2);
    const stopped = await failure(() => build(hard).steps[1]?.handler({}));
    expect(stopped).toBeInstanceOf(EnsureError);
  });

  it("collects the failures of a node's matchers too, and those of its hooks", async () => {
    const root = defineSuite({ assertions: { mode: "soft", matchers: { toBeEven } } });
    root.Before(({ ensure }: any) => {
      ensure(1).toBeEven();
      ensure(3).toBeEven();
    });
    root.Given("a step", ({ ensure }: any) => {
      ensure(1).toBeEven();
      ensure(2).not.toBeEven();
    });
    const built = build(root);
    const hook = await failure(() => built.hooks[0]?.handler({ world: {} }));
    expect(hook).toBeInstanceOf(EnsureAggregateError);
    expect(hook.failures).toHaveLength(2);
    const step = await failure(() => built.steps[0]?.handler({}));
    expect(step.failures).toHaveLength(2);
  });

  it("lists a step's own error beside the failures it collected, as `ensure.all` does", async () => {
    const root = defineSuite({ assertions: { mode: "soft" } });
    root.Given("a throwing step", ({ ensure }: any) => {
      ensure(1).toBe(2);
      throw new Error("the step's own error");
    });
    const error = await failure(() => build(root).steps[0]?.handler({}));
    expect(error).toBeInstanceOf(EnsureAggregateError);
    expect(error.failures.map((entry: { kind: string }) => entry.kind)).toEqual(["assertion", "error"]);
    expect(error.message).toContain("the step's own error");
  });

  it("collects the failure of an asynchronous matcher in a soft node", async () => {
    const root = defineSuite({ assertions: { mode: "soft", matchers: { toBeSoon } } });
    root.Given("a late failure", ({ ensure }: any) => {
      ensure(30).toBeSoon();
      ensure(1).toBe(2);
    });
    const error = await failure(() => build(root).steps[0]?.handler({}));
    expect(error).toBeInstanceOf(EnsureAggregateError);
    expect(error.failures).toHaveLength(2);
  });

  it("collects in the executor's own step scope too, with the node's matchers; a failed check ends its chain", async () => {
    const reached: string[] = [];
    const error = await failure(() =>
      inStep(
        ({ ensure }) => {
          ensure(3).toBeEven();
          const shown = ensure(5).toBeGreaterThan(1).value;
          expect(shown).toBe(5);
          ensure.soft(1).toBe(2);
          ensure(5).toBeGreaterThan(9).value;
          reached.push("after a failed check read its value");
        },
        { assertions: { mode: "soft", matchers: { toBeEven } } }
      )
    );
    expect(reached).toEqual([]);
    expect(error).toBeInstanceOf(EnsureAggregateError);
    expect(error.failures.map((entry: { matcher: string }) => entry.matcher)).toEqual(["toBeEven", "toBe", "toBeGreaterThan"]);
  });

  it("leaves the imported `ensure` hard: it still stops the step, and is listed with what was collected", async () => {
    const root = defineSuite({ assertions: { mode: "soft" } });
    const reached: string[] = [];
    root.Given("an imported check", ({ ensure }: any) => {
      ensure(1).toBe(2);
      importedEnsure(3).toBe(4);
      reached.push("after the imported check");
    });
    const error = await failure(() => build(root).steps[0]?.handler({}));
    expect(reached).toEqual([]);
    expect(error).toBeInstanceOf(EnsureAggregateError);
    expect(error.failures).toHaveLength(2);
  });

  it("lets a probe catch the imported `ensure`'s failure, as in a hard node", async () => {
    const root = defineSuite({ assertions: { mode: "soft" } });
    let caught: unknown;
    root.Given("a probe", () => {
      try {
        importedEnsure(1).toBe(2);
      } catch (error) {
        caught = error;
      }
    });
    await build(root).steps[0]?.handler({});
    expect(caught).toBeInstanceOf(EnsureError);
  });

  it("leaves nothing behind for the next step when a step of a soft node threw", async () => {
    const root = defineSuite({ assertions: { mode: "soft" } });
    root.Given("a failing step", ({ ensure }: any) => ensure(1).toBe(2));
    root.Given("a clean step", () => undefined);
    const { steps } = build(root);
    const raw = {};
    await failure(() => steps[0]?.handler(raw));
    await expect(steps[1]?.handler(raw)).resolves.toBeUndefined();
  });
});

describe("what a verdict shows: `actual` and `expected` (D-101)", () => {
  type Reply = { status: number; request: { headers: { authorization: string } } };
  const reply: Reply = { status: 500, request: { headers: { authorization: "Bearer x" } } };
  const toHaveStatus = defineMatcher({
    check: (actual: Reply, expected: number) => ({ pass: actual.status === expected, actual: actual.status, expected }),
  });
  const toBeQuiet = defineMatcher({ check: (actual: Reply) => ({ pass: actual.status < 300 }) });
  const declaration = { assertions: { matchers: { toHaveStatus, toBeQuiet } } };

  it("prints exactly what the check returned, and not the subject", async () => {
    const error = await failure(() => inStep(({ ensure }) => ensure(reply).toHaveStatus(200), declaration));
    expect(error).toBeInstanceOf(EnsureError);
    expect(error.actual).toBe(500);
    expect(error.expected).toBe(200);
    expect(error.message).toContain("Received: 500");
    expect(error.message).toContain("Expected: 200");
    expect(error.message).not.toContain("authorization");
    expect(error.message).not.toContain("Bearer x");
  });

  it("shows the same under `.not`, `ensure.soft` and `ensure.all`", async () => {
    const negated = await failure(() => inStep(({ ensure }) => ensure(reply).not.toHaveStatus(500), declaration));
    expect(negated.message).toContain("Received: 500");
    expect(negated.message).not.toContain("Bearer x");
    const soft = await failure(() => inStep(({ ensure }) => ensure.soft(reply).toHaveStatus(200), declaration));
    expect(soft.message).toContain("Received: 500");
    expect(soft.message).not.toContain("Bearer x");
  });

  it("is kept when the check is asynchronous", async () => {
    const later = defineMatcher({ check: async (actual: Reply) => ({ pass: false, actual: actual.status }) });
    const error = await failure(() => inStep(({ ensure }) => ensure(reply).toBeLater(), { assertions: { matchers: { toBeLater: later } } }));
    expect(error.message).toContain("Received: 500");
    expect(error.message).not.toContain("Bearer x");
  });

  it("shows no subject when the check returns `actual: undefined`", async () => {
    const toHaveHeader = defineMatcher({
      check: (actual: Reply, name: string) => {
        const value = (actual as unknown as { headers?: Record<string, string> }).headers?.[name];
        return { pass: value !== undefined, actual: value, expected: `a "${name}" header` };
      },
    });
    const error = await failure(() => inStep(({ ensure }) => ensure(reply).toHaveHeader("x-trace"), { assertions: { matchers: { toHaveHeader } } }));
    expect(error.actual).toBeUndefined();
    expect(error.message).not.toContain("Received");
    expect(error.message).toMatch(/Expected: .*x-trace/u);
    expect(error.message).not.toContain("authorization");
    expect(error.message).not.toContain("Bearer x");
  });

  it("prints the subject as before when the check returns neither", async () => {
    const error = await failure(() => inStep(({ ensure }) => ensure({ status: 500 }).toBeQuiet(), declaration));
    expect(error.actual).toEqual({ status: 500 });
    expect(error.expected).toBeUndefined();
    expect(error.message).toContain("Received: { status: 500 }");
    expect(error.message).not.toContain("Expected:");
  });
});

describe("a matcher's failure message (D-93)", () => {
  const MENU = ["espresso", "latte", "cortado"];
  const toBeOnTheMenu = defineMatcher({
    check: (actual: string) => ({
      pass: MENU.includes(actual),
      message: (negated: boolean) => (negated ? `${actual} is on the menu (${MENU.join(", ")})` : `${actual} is not on the menu (${MENU.join(", ")})`),
    }),
  });
  const toBeShort = defineMatcher({
    check: (actual: string) => ({ pass: actual.length < 4, message: `"${actual}" is too long` }),
  });
  const toBeSoonWithReason = defineMatcher({
    check: async (actual: number) => ({ pass: actual < 10, message: () => `${actual} is not soon` }),
  });
  const declaration = { assertions: { matchers: { toBeOnTheMenu, toBeShort, toBeSoonWithReason } } };

  it("is shown in place of the generic text when the check fails", async () => {
    const error = await failure(() => inStep(({ ensure }) => ensure("cappuccino").toBeOnTheMenu(), declaration));
    expect(error).toBeInstanceOf(EnsureError);
    expect(error.message).toContain("cappuccino is not on the menu (espresso, latte, cortado)");
    expect(error.message).not.toContain("Expected value to pass");
    expect(error.message).toContain("Received: 'cappuccino'");
    expect(error.matcher).toBe("toBeOnTheMenu");
  });

  it("is a function of the negation, so `.not` says why too", async () => {
    await inStep(({ ensure }) => ensure("latte").toBeOnTheMenu(), declaration);
    const error = await failure(() => inStep(({ ensure }) => ensure("latte").not.toBeOnTheMenu(), declaration));
    expect(error.message).toContain("latte is on the menu (espresso, latte, cortado)");
    await inStep(({ ensure }) => ensure("cappuccino").not.toBeOnTheMenu(), declaration);
  });

  it("may be a plain string, for either side of the negation", async () => {
    const plain = await failure(() => inStep(({ ensure }) => ensure("espresso").toBeShort(), declaration));
    expect(plain.message).toContain('"espresso" is too long');
    const negated = await failure(() => inStep(({ ensure }) => ensure("tea").not.toBeShort(), declaration));
    expect(negated.message).toContain('"tea" is too long');
  });

  it("is kept when the check is asynchronous", async () => {
    const error = await failure(() => inStep(({ ensure }) => ensure(30).toBeSoonWithReason(), declaration));
    expect(error.message).toContain("30 is not soon");
  });

  it("is kept when the failure is collected, by `ensure.soft`, `ensure.all` and a soft node", async () => {
    const soft = await failure(() => inStep(({ ensure }) => ensure.soft("cappuccino").toBeOnTheMenu(), declaration));
    expect(soft).toBeInstanceOf(EnsureAggregateError);
    expect(soft.message).toContain("cappuccino is not on the menu");
    resetRegistry();
    const root = defineSuite({ assertions: { mode: "soft", matchers: { toBeOnTheMenu } } });
    root.Given("two bad orders", ({ ensure }: any) => {
      ensure("cappuccino").toBeOnTheMenu();
      ensure("mocha").toBeOnTheMenu();
    });
    const collected = await failure(() => build(root).steps[0]?.handler({}));
    expect(collected.message).toContain("cappuccino is not on the menu");
    expect(collected.message).toContain("mocha is not on the menu");
  });

  it("is ignored when the check passes", async () => {
    await inStep(({ ensure }) => {
      ensure("tea").toBeShort();
      ensure("espresso").not.toBeShort();
    }, declaration);
  });

  it("is added to the diff when `is.<matcher>()` fails inside `toEqual`, which keeps the diff", async () => {
    const error = await failure(() =>
      inStep(({ ensure, is }) => ensure({ drink: "cappuccino", extras: 0 }).toEqual({ drink: is.toBeOnTheMenu(), extras: 0 }), declaration)
    );
    expect(error).toBeInstanceOf(EnsureError);
    expect(error.message).toContain("is.toBeOnTheMenu()");
    expect(error.message).toContain("cappuccino is not on the menu (espresso, latte, cortado)");
    expect(error.message).toContain("- Expected");
    expect(error.message).toContain("+ Received");
  });

  it("is not added when the value passes", async () => {
    await inStep(({ ensure, is }) => ensure({ drink: "latte" }).toEqual({ drink: is.toBeOnTheMenu() }), declaration);
  });

  it("a message that is neither text nor a function is AM2502", () => {
    const bad = defineMatcher({ check: () => ({ pass: false, message: 5 as never }) });
    return expect(inStep(({ ensure }) => ensure(1).toBeBad(), { assertions: { matchers: { toBeBad: bad } } })).rejects.toThrow(/AM2502.*message/);
  });
});

describe("a node's matchers in every view and block of the world's ensure (D-94)", () => {
  // A node's `toEqual` that ignores case shadows the built-in, so a view that used the base engine would show.
  const toEqual = defineMatcher({
    check: (actual: string, expected: string) => ({
      pass: String(actual).toLowerCase() === String(expected).toLowerCase(),
      message: `${String(actual)} is not ${String(expected)}, even ignoring case`,
    }),
  });
  const declaration = { assertions: { matchers: { toEqual, toBeEven, toBeSoon } } };
  const soft = { assertions: { mode: "soft", matchers: { toEqual, toBeEven, toBeSoon } } };

  describe("resolves", () => {
    it("runs the node's matcher that shadows a built-in, and one the node added", async () => {
      await inStep(async ({ ensure }) => {
        await ensure(Promise.resolve("a")).resolves.toEqual("A");
        await ensure(Promise.resolve(4)).resolves.toBeEven();
        await ensure(Promise.resolve(3)).resolves.not.toBeEven();
        await ensure(Promise.resolve(3)).not.resolves.toBeEven();
      }, declaration);
    });

    it("fails with the node's matcher's message and error class", async () => {
      const error = await failure(() => inStep(async ({ ensure }) => ensure(Promise.resolve("a")).resolves.toEqual("b"), declaration));
      expect(error).toBeInstanceOf(EnsureError);
      expect(error.message).toContain("a is not b, even ignoring case");
      const odd = await failure(() => inStep(async ({ ensure }) => ensure(Promise.resolve(3)).resolves.toBeEven(), declaration));
      expect(odd).toBeInstanceOf(EnsureError);
      expect(odd.matcher).toContain("toBeEven");
    });

    it("waits for an asynchronous matcher's verdict before the call settles", async () => {
      await inStep(async ({ ensure }) => ensure(Promise.resolve(3)).resolves.toBeSoon(), declaration);
      const error = await failure(() => inStep(async ({ ensure }) => ensure(Promise.resolve(30)).resolves.toBeSoon(), declaration));
      expect(error).toBeInstanceOf(EnsureError);
      expect(error.matcher).toContain("toBeSoon");
    });

    it("is collected by `ensure.soft` and by a soft node like a built-in's failure", async () => {
      const viaSoft = await failure(() => inStep(async ({ ensure }) => ensure.soft(Promise.resolve(3)).resolves.toBeEven(), declaration));
      expect(viaSoft).toBeInstanceOf(EnsureAggregateError);
      const viaNode = await failure(() =>
        inStep(async ({ ensure }) => {
          await ensure(Promise.resolve(3)).resolves.toBeEven();
          await ensure(Promise.resolve("a")).resolves.toEqual("b");
        }, soft)
      );
      expect(viaNode).toBeInstanceOf(EnsureAggregateError);
      expect(viaNode.failures).toHaveLength(2);
    });
  });

  describe("rejects", () => {
    it("keeps working in a node with matchers, whose names it does not take", async () => {
      await inStep(async ({ ensure }) => {
        await ensure(Promise.reject(new Error("closed"))).rejects.toThrow("closed");
      }, declaration);
      const error = await failure(() => inStep(async ({ ensure }) => ensure(Promise.resolve(1)).rejects.toThrow(), declaration));
      expect(error).toBeInstanceOf(EnsureError);
    });
  });

  describe("ensure.eventually", () => {
    it("runs the node's matchers on every attempt", async () => {
      await inStep(async ({ ensure }) => {
        await ensure.eventually(() => "a", { attempts: 2 }).toEqual("A");
        let tries = 0;
        await ensure.eventually(() => (tries += 1), { attempts: 5, interval: 1 }).toBeEven();
        await ensure.eventually(() => 3, { attempts: 2 }).not.toBeEven();
      }, declaration);
    });

    it("fails when the budget is spent, and says what the node's matcher said", async () => {
      const error = await failure(() => inStep(async ({ ensure }) => ensure.eventually(() => "a", { attempts: 2, interval: 1 }).toEqual("b"), declaration));
      expect(error).toBeInstanceOf(EnsureError);
      expect(error.message).toContain("a is not b, even ignoring case");
    });

    it("waits for an asynchronous matcher's verdict on each attempt", async () => {
      await inStep(async ({ ensure }) => {
        let value = 30;
        await ensure.eventually(() => { const next = value; value = 3; return next; }, { attempts: 3, interval: 1 }).toBeSoon();
      }, declaration);
      const error = await failure(() => inStep(async ({ ensure }) => ensure.eventually(() => 30, { attempts: 2, interval: 1 }).toBeSoon(), declaration));
      expect(error).toBeInstanceOf(EnsureError);
    });

    it("has a soft form, which a soft node's world also has", async () => {
      const error = await failure(() => inStep(async ({ ensure }) => ensure.soft.eventually(() => 3, { attempts: 1 }).toBeEven(), declaration));
      expect(error).toBeInstanceOf(EnsureAggregateError);
    });
  });

  describe("each, map, pluck and prop", () => {
    it("run the node's matchers on every element", async () => {
      await inStep(({ ensure }) => {
        ensure(["a", "A"]).each((word: any) => word.toEqual("A"));
        ensure([2, 4]).each((n: any) => n.toBeEven());
        ensure([{ n: 2 }, { n: 4 }]).pluck("n").toSatisfyAll((n: any) => n.toBeEven());
        ensure({ n: 2 }).prop("n").toBeEven();
        ensure([1, 2]).map((n: number) => n * 2).each((n: any) => n.toBeEven());
        ensure([1, 3]).each((n: any) => n.not.toBeEven());
      }, declaration);
      const error = await failure(() => inStep(({ ensure }) => ensure([2, 3]).each((n: any) => n.toBeEven()), declaration));
      expect(error).toBeInstanceOf(EnsureError);
    });
  });

  describe("ensure.all inside a soft node", () => {
    it("is the innermost scope: the block throws its own aggregate, which the step can catch", async () => {
      let caught: any;
      await inStep(({ ensure }) => {
        try {
          ensure.all(() => {
            ensure(1).toBe(2);
            ensure(3).toBeEven();
          });
        } catch (error) {
          caught = error;
        }
      }, soft);
      expect(caught).toBeInstanceOf(EnsureAggregateError);
      expect(caught.failures).toHaveLength(2);
    });

    it("leaves the step's own failures to the step: a failure outside the block is still collected at its end", async () => {
      let caught: any;
      const error = await failure(() =>
        inStep(({ ensure }) => {
          ensure(5).toBe(6);
          try {
            ensure.all(() => ensure(1).toBe(2));
          } catch (thrown) {
            caught = thrown;
          }
          ensure(3).toBeEven();
        }, soft)
      );
      expect(caught).toBeInstanceOf(EnsureAggregateError);
      expect(caught.failures).toHaveLength(1);
      expect(error).toBeInstanceOf(EnsureAggregateError);
      expect(error.failures).toHaveLength(2);
    });

    it("lets an uncaught block fail the step with the block's aggregate", async () => {
      const error = await failure(() => inStep(({ ensure }) => ensure.all(() => ensure(1).toBe(2)), soft));
      expect(error).toBeInstanceOf(EnsureAggregateError);
      expect(error.failures).toHaveLength(1);
    });

    it("passes when nothing in the block fails, and returns the callback's value", async () => {
      let value: unknown;
      await inStep(({ ensure }) => {
        value = ensure.all(() => {
          ensure(2).toBeEven();
          return "done";
        });
      }, soft);
      expect(value).toBe("done");
    });
  });

  describe("a callback that is checked synchronously (toSatisfyAny, toSatisfyAll)", () => {
    it("takes a node's synchronous matcher and combines the verdicts", async () => {
      await inStep(({ ensure }) => {
        ensure([1, 2]).toSatisfyAny((n: any) => n.toBeEven());
        ensure([2, 4]).toSatisfyAll((n: any) => n.toBeEven());
      }, declaration);
    });

    it("rejects a node's asynchronous matcher there, in a hard node, a soft node and a block", async () => {
      for (const declared of [declaration, soft]) {
        const direct = await failure(() => inStep(({ ensure }) => ensure([1, 2]).toSatisfyAny((n: any) => n.toBeSoon()), declared));
        expect(direct).toBeInstanceOf(TypeError);
        expect(direct.message).toContain("toSatisfyAny");
        const inBlock = await failure(() =>
          inStep(async ({ ensure }) => {
            await ensure.all(() => ensure([1, 2]).toSatisfyAll((n: any) => n.toBeSoon()));
          }, declared)
        );
        expect(inBlock).toBeInstanceOf(TypeError);
      }
    });
  });

  describe("ensure.soft with an asynchronous node matcher", () => {
    const actuals = (error: any) => error.failures.map((entry: { error: { actual: unknown } }) => entry.error.actual);

    it("reports two failing asynchronous soft assertions as one aggregate with both, in call order", async () => {
      const error = await failure(() =>
        inStep(({ ensure }) => {
          ensure.soft(30).toBeSoon();
          ensure.soft(40).toBeSoon();
        }, declaration)
      );
      expect(error).toBeInstanceOf(EnsureAggregateError);
      expect(actuals(error)).toEqual([30, 40]);
    });

    it("lists a synchronous and an asynchronous failure together, in call order", async () => {
      const syncFirst = await failure(() =>
        inStep(({ ensure }) => {
          ensure.soft(3).toBeEven();
          ensure.soft(30).toBeSoon();
        }, declaration)
      );
      expect(actuals(syncFirst)).toEqual([3, 30]);
      const asyncFirst = await failure(() =>
        inStep(({ ensure }) => {
          ensure.soft(30).toBeSoon();
          ensure.soft(3).toBeEven();
        }, declaration)
      );
      expect(asyncFirst).toBeInstanceOf(EnsureAggregateError);
      expect(actuals(asyncFirst)).toEqual([30, 3]);
    });

    it("records nothing for a passing asynchronous soft assertion", async () => {
      await inStep(({ ensure }) => {
        ensure.soft(3).toBeSoon();
        ensure.soft(30).not.toBeSoon();
      }, declaration);
      const error = await failure(() =>
        inStep(({ ensure }) => {
          ensure.soft(3).toBeSoon();
          ensure.soft(30).toBeSoon();
        }, declaration)
      );
      expect(error.failures).toHaveLength(1);
    });

    it("does the same in a soft node, for `ensure` and `ensure.soft`", async () => {
      const error = await failure(() =>
        inStep(({ ensure }) => {
          ensure(30).toBeSoon();
          ensure.soft(40).toBeSoon();
          ensure(3).toBeEven();
        }, soft)
      );
      expect(error).toBeInstanceOf(EnsureAggregateError);
      expect(actuals(error)).toEqual([30, 40, 3]);
    });

    it("does not leave an unhandled rejection when the matcher crashes while the step awaits other work", async () => {
      const crashes = defineMatcher({
        check: async (_actual: number) => {
          throw new TypeError("the matcher crashed");
        },
      });
      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown) => unhandled.push(reason);
      process.on("unhandledRejection", onUnhandled);
      try {
        const error = await failure(() =>
          inStep(async ({ ensure }) => {
            ensure.soft(1).toCrash();
            await new Promise((resolve) => setTimeout(resolve, 20));
          }, { assertions: { matchers: { toCrash: crashes } } })
        );
        await new Promise((resolve) => setTimeout(resolve, 5));
        expect(unhandled).toEqual([]);
        expect(error).toBeInstanceOf(TypeError);
        expect(error.message).toBe("the matcher crashed");
      } finally {
        process.off("unhandledRejection", onUnhandled);
      }
    });
  });

  describe("a verdict that is recorded is always reported", () => {
    const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const toBreak = defineMatcher({
      check: async (_actual: number) => {
        throw new Error("the matcher broke");
      },
    });
    const breaking = { assertions: { matchers: { toBreak, toBeSoon } } };
    const breakingSoft = { assertions: { mode: "soft", matchers: { toBreak, toBeSoon } } };

    it("fails the step with a matcher's crash that settled while the step awaited other work, hard and soft", async () => {
      for (const declared of [breaking, breakingSoft]) {
        const error = await failure(() =>
          inStep(async ({ ensure }) => {
            ensure(1).toBreak();
            await later(15);
          }, declared)
        );
        expect(error.message).toContain("the matcher broke");
      }
    });

    it("fails an `ensure.all` block with it, hard and soft", async () => {
      for (const declared of [breaking, breakingSoft]) {
        const error = await failure(() =>
          inStep(async ({ ensure }) => {
            await ensure.all(async () => {
              ensure(1).toBreak();
              await later(15);
            });
          }, declared)
        );
        expect(error.message).toContain("the matcher broke");
      }
    });

    it("reports an asynchronous matcher on the chain `resolves` or `eventually` returned, hard and soft", async () => {
      for (const declared of [declaration, soft]) {
        const afterResolves = await failure(() =>
          inStep(async ({ ensure }) => {
            const chain = await ensure(Promise.resolve(30)).resolves.toBe(30);
            chain.toBeSoon();
          }, declared)
        );
        expect(afterResolves).toBeInstanceOf(declared === soft ? EnsureAggregateError : EnsureError);
        const afterEventually = await failure(() =>
          inStep(async ({ ensure }) => {
            const chain = await ensure.eventually(() => 30, { attempts: 1 }).toBe(30);
            chain.toBeSoon();
          }, declared)
        );
        expect(afterEventually).toBeInstanceOf(declared === soft ? EnsureAggregateError : EnsureError);
      }
    });

    it("reports it from inside a block, and lists it with the block's other failures", async () => {
      for (const declared of [declaration, soft]) {
        const error = await failure(() =>
          inStep(async ({ ensure }) => {
            await ensure.all(async () => {
              const chain = await ensure(Promise.resolve(30)).resolves.toBe(30);
              chain.toBeSoon();
              ensure(1).toBe(2);
            });
          }, declared)
        );
        expect(error).toBeInstanceOf(EnsureAggregateError);
        expect(error.failures).toHaveLength(2);
      }
    });
  });

  describe("an asynchronous matcher in ensure.all", () => {
    it("is waited for by an async block, in a hard node: its failure is listed with the synchronous ones", async () => {
      const error = await failure(() =>
        inStep(
          ({ ensure }) =>
            ensure.all(async () => {
              ensure(30).toBeSoon();
              ensure(1).toBe(2);
            }),
          declaration
        )
      );
      expect(error).toBeInstanceOf(EnsureAggregateError);
      expect(error.failures).toHaveLength(2);
      expect(error.failures.map((failure: { matcher: string }) => failure.matcher).sort()).toEqual(["toBe", "toBeSoon"]);
    });

    it("is waited for when it is the only failure", async () => {
      const error = await failure(() => inStep(({ ensure }) => ensure.all(async () => { ensure(30).toBeSoon(); }), declaration));
      expect(error).toBeInstanceOf(EnsureAggregateError);
      expect(error.failures).toHaveLength(1);
      await inStep(({ ensure }) => ensure.all(async () => { ensure(3).toBeSoon(); }), declaration);
    });

    it("makes a block with a synchronous callback return a promise to await", async () => {
      const error = await failure(() =>
        inStep(async ({ ensure }) => {
          await ensure.all(() => {
            ensure(30).toBeSoon();
            ensure(1).toBe(2);
          });
        }, declaration)
      );
      expect(error).toBeInstanceOf(EnsureAggregateError);
      expect(error.failures).toHaveLength(2);
    });

    it("fails the step when that promise is not awaited, as an un-awaited `resolves` does (AM5001)", async () => {
      const error = await failure(() =>
        inStep(({ ensure }) => {
          ensure.all(() => {
            ensure(30).toBeSoon();
          });
        }, declaration)
      );
      expect(error).toBeInstanceOf(UnawaitedAssertionError);
      expect(error.code).toBe("AM5001");
      expect(error.message).toContain("ensure.all");
    });

    it("is waited for in a soft node, inside a block and outside one", async () => {
      const inBlock = await failure(() =>
        inStep(({ ensure }) => ensure.all(async () => { ensure(30).toBeSoon(); ensure(1).toBe(2); }), soft)
      );
      expect(inBlock).toBeInstanceOf(EnsureAggregateError);
      expect(inBlock.failures).toHaveLength(2);
      const outside = await failure(() =>
        inStep(({ ensure }) => {
          ensure(30).toBeSoon();
          ensure(1).toBe(2);
        }, soft)
      );
      expect(outside).toBeInstanceOf(EnsureAggregateError);
      expect(outside.failures).toHaveLength(2);
    });

    it("joins the outer block when the block is nested", async () => {
      const error = await failure(() =>
        inStep(
          ({ ensure }) =>
            ensure.all(async () => {
              await ensure.all(async () => { ensure(30).toBeSoon(); });
              ensure(1).toBe(2);
            }),
          declaration
        )
      );
      expect(error).toBeInstanceOf(EnsureAggregateError);
      expect(error.failures).toHaveLength(2);
    });

    it("does not fail a block whose asynchronous matcher passes", async () => {
      await inStep(async ({ ensure }) => {
        await ensure.all(async () => {
          ensure(3).toBeSoon();
          ensure(4).toBeEven();
        });
      }, declaration);
    });
  });
});

describe("the world's async views are the engine's own", () => {
  const toBreak = defineMatcher({
    check: (_actual: number) => {
      throw new Error("the matcher broke");
    },
  });
  const hardDeclared = { assertions: { matchers: { toBreak } } };
  const softDeclared = { assertions: { mode: "soft", matchers: { toBreak } } };

  it("fails the step when an un-awaited `resolves` or `rejects` is left behind (AM5001), in a hard and a soft node", async () => {
    for (const declared of [hardDeclared, softDeclared]) {
      const resolves = await failure(() =>
        inStep(({ ensure }) => {
          ensure(Promise.resolve(1)).resolves.toBe(1);
        }, declared)
      );
      expect(resolves).toBeInstanceOf(UnawaitedAssertionError);
      expect(resolves.code).toBe("AM5001");
      const rejects = await failure(() =>
        inStep(({ ensure }) => {
          ensure(Promise.reject(new Error("closed"))).rejects.toThrow("closed");
        }, declared)
      );
      expect(rejects).toBeInstanceOf(UnawaitedAssertionError);
    }
  });

  it("does not fail a step for a crash under `resolves` that the step caught, in a hard node, a soft node and a block", async () => {
    for (const declared of [hardDeclared, softDeclared]) {
      let caught: unknown;
      await inStep(async ({ ensure }) => {
        try {
          await ensure(Promise.resolve(1)).resolves.toBreak();
        } catch (error) {
          caught = error;
        }
      }, declared);
      expect((caught as Error).message).toBe("the matcher broke");

      let caughtInBlock: unknown;
      await inStep(async ({ ensure }) => {
        await ensure.all(async () => {
          try {
            await ensure(Promise.resolve(1)).resolves.toBreak();
          } catch (error) {
            caughtInBlock = error;
          }
        });
      }, declared);
      expect((caughtInBlock as Error).message).toBe("the matcher broke");
    }
  });

  it("fails the step with a crash under `resolves` that nobody caught", async () => {
    for (const declared of [hardDeclared, softDeclared]) {
      const error = await failure(() => inStep(async ({ ensure }) => ensure(Promise.resolve(1)).resolves.toBreak(), declared));
      expect((error as Error).message).toBe("the matcher broke");
    }
  });
});

describe("names a node cannot take", () => {
  it("refuses a matcher named like a member of every chain, with AM2502", () => {
    for (const name of ["not", "value", "resolves", "tap"]) {
      expect(() => defineSuite({ assertions: { matchers: { [name]: toBeEven } } })).toThrow(/AM2502.*member of every ensure/);
    }
  });

  it("refuses a matcher named like an internal of the engine's chain, with AM2502", () => {
    for (const name of ["fail", "state", "runCustom", "takeVerdicts", "createContext", "constructor", "then"]) {
      expect(() => defineSuite({ assertions: { matchers: { [name]: toBeEven } } })).toThrow(/AM2502.*member of every ensure/);
    }
  });

  it("refuses a facet named like a reserved member of ensure, with AM2502", () => {
    for (const name of ["soft", "all", "eventually", "not"]) {
      expect(() => defineSuite({ assertions: { facets: { [name]: defineFacet(() => ({})) } } })).toThrow(/AM2502.*reserved by ensure/);
    }
  });

  it("lets a matcher take the name of a built-in matcher: the node's is the one that runs", async () => {
    const toBeUUID = defineMatcher({ check: (actual: string) => ({ pass: actual === "mine" }) });
    await inStep(({ ensure, is }) => {
      ensure("mine").toBeUUID();
      ensure("mine").toEqual(is.toBeUUID());
    }, { assertions: { matchers: { toBeUUID } } });
  });
});

describe("a secret in an assertion", () => {
  const use = (): void => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, ".env"), "TOKEN=hunter2hunter2");
    getRegistry().envContext = { root: dir, environment: "default", requirements: {}, onMissing: "skip" } as EnvContext;
  };

  const everywhere = (value: unknown, seen: string[] = [], depth = 0): string[] => {
    if (typeof value === "string") {
      seen.push(value);
    } else if (depth < 6 && typeof value === "object" && value !== null) {
      for (const key of ["message", "stack", "actual", "expected", "cause", "error"]) {
        everywhere((value as Record<string, unknown>)[key], seen, depth + 1);
      }
      for (const entry of (value as { failures?: unknown[] }).failures ?? []) {
        everywhere(entry, seen, depth + 1);
      }
    }
    return seen;
  };

  it("is masked in the diff of a failed assertion on the world", async () => {
    use();
    const root = defineSuite({ env: defineEnv({ TOKEN: e.string().secret() }) } as never);
    root.Given("a leak", ({ env, ensure }: any) => ensure({ token: env.TOKEN }).toEqual({ token: "something else" }));
    const error = await failure(() => build(root).steps[0]?.handler({}));
    expect(error).toBeInstanceOf(EnsureError);
    const text = everywhere(error).join("\n");
    expect(text).not.toContain("hunter2hunter2");
    expect(text).toContain("‹TOKEN›");
  });

  it("is masked in the aggregate of a soft node in the executor's step scope", async () => {
    use();
    const root = defineSuite({ env: defineEnv({ TOKEN: e.string().secret() }), assertions: { mode: "soft" } } as never);
    root.Given("a leak", ({ env, ensure }: any) => {
      ensure(env.TOKEN).toBe("something else");
      ensure({ token: env.TOKEN }).toEqual({ token: "another thing" });
    });
    const error = await failure(() => runInStepScope(async () => build(root).steps[0]?.handler({})));
    expect(error).toBeInstanceOf(EnsureAggregateError);
    const text = everywhere(error).join("\n");
    expect(text).not.toContain("hunter2hunter2");
  });

  it("is masked in the aggregate of a soft node, down to the failures it keeps", async () => {
    use();
    const root = defineSuite({ env: defineEnv({ TOKEN: e.string().secret() }), assertions: { mode: "soft" } } as never);
    root.Given("a leak", ({ env, ensure }: any) => {
      ensure(env.TOKEN).toBe("something else");
      ensure({ token: env.TOKEN }).toEqual({ token: "another thing" });
    });
    const error = await failure(() => build(root).steps[0]?.handler({}));
    expect(error).toBeInstanceOf(EnsureAggregateError);
    expect(error.failures).toHaveLength(2);
    const text = everywhere(error).join("\n");
    expect(text).not.toContain("hunter2hunter2");
    expect(text).toContain("‹TOKEN›");
  });
});


type Ok = { readonly status: 200; readonly data: string[] };
type Failed = { readonly status: 500; readonly error: string };
type Reply = Ok | Failed;
type ByStatus<R, E> = number extends E ? R : R extends { readonly status: E } ? R : never;
interface StatusNarrowing extends Narrowing {
  readonly to: ByStatus<this["subject"], this["args"][0]>;
}
const toHaveStatus = defineMatcher<{ readonly status: number }, [expected: number], StatusNarrowing>({
  check: (actual, expected) => ({ pass: actual.status === expected, actual: actual.status, expected }),
});
const seen: string[] = [];
const toHaveData = defineMatcher({
  check: (actual: { readonly data: string[] }) => {
    seen.push("toHaveData");
    return { pass: actual.data.length > 0 };
  },
});
const failed: Reply = { status: 500, error: "boom" };
const run = (node: unknown): Promise<any> => failure(() => runInStepScope(async () => build(node).steps[0]?.handler({})));

describe("a narrowed chain where failures are collected (D-102)", () => {
  it("a soft node: .value of the narrowed chain throws the status failure, not a TypeError; listed once", async () => {
    const root = defineSuite({ assertions: { mode: "soft", matchers: { toHaveStatus, toHaveData } } });
    const reached: string[] = [];
    root.Given("a reply", ({ ensure }) => {
      ensure(1).toBe(2);
      reached.push("after a collected failure");
      const count = ensure(failed as Reply).toHaveStatus(200).value.data.length;
      reached.push(`count ${count}`);
    });
    const error = await run(root);
    expect(reached).toEqual(["after a collected failure"]);
    expect(error).toBeInstanceOf(EnsureAggregateError);
    expect(error.failures.map((f: any) => [f.kind, f.matcher])).toEqual([["assertion", "toBe"], ["assertion", "toHaveStatus"]]);
    expect(error.failures[1].error).toBeInstanceOf(EnsureError);
  });

  it("a soft node, inherited: the same, and a matcher chained after the failed one does not run", async () => {
    const root = defineSuite({ assertions: { mode: "soft", matchers: { toHaveStatus, toHaveData } } });
    const below = root.group("below", {}).module("m", {});
    const reached: string[] = [];
    below.Given("a reply", ({ ensure }) => {
      ensure(failed as Reply).toHaveStatus(200).toHaveData();
      reached.push("next statement");
      ensure(failed as Reply).toHaveStatus(500);
      reached.push("a passing narrowed chain");
      const message: string = ensure(failed as Reply).toHaveStatus(500).value.error;
      reached.push(message);
    });
    const error = await run(below);
    expect(seen).toEqual([]);
    expect(reached).toEqual(["next statement", "a passing narrowed chain", "boom"]);
    expect(error.failures.map((f: any) => f.matcher)).toEqual(["toHaveStatus"]);
  });

  it("a hard node inside ensure.all: the same", async () => {
    const root = defineSuite({ assertions: { matchers: { toHaveStatus, toHaveData } } });
    const reached: string[] = [];
    root.Given("a reply", ({ ensure }) => {
      ensure.all(() => {
        ensure(failed as Reply).toHaveStatus(200).toHaveData();
        reached.push("next statement");
        const count = ensure(failed as Reply).toHaveStatus(200).value.data.length;
        reached.push(`count ${count}`);
      });
    });
    const error = await run(root);
    expect(seen).toEqual([]);
    expect(reached).toEqual(["next statement"]);
    expect(error.failures.map((f: any) => [f.kind, f.matcher])).toEqual([["assertion", "toHaveStatus"], ["assertion", "toHaveStatus"]]);
  });

  it("ensure.soft on any node: every check runs, nothing narrows", async () => {
    const root = defineSuite({ assertions: { matchers: { toHaveStatus } } });
    root.Given("a reply", ({ ensure }) => {
      ensure.soft(failed as Reply).toHaveStatus(200).toHaveStatus(201);
    });
    const error = await run(root);
    expect(error.failures.map((f: any) => f.matcher)).toEqual(["toHaveStatus", "toHaveStatus"]);
  });
  it("a pack anchored on a hard node, attached to a soft node below: typed hard, collected at run time, and safe", async () => {
    const root = defineSuite({ assertions: { matchers: { toHaveStatus, toHaveData } } });
    const reached: string[] = [];
    const pack = defineStepPack(root, "reads-value", ({ Given }) => {
      Given("a reply", ({ ensure }) => {
        ensure(1).toBe(2);
        reached.push("after a collected failure");
        const count = ensure(failed as Reply).toHaveStatus(200).value.data.length;
        reached.push(`count ${count}`);
      });
    });
    const below = root.group("soft-below", { assertions: { mode: "soft" }, use: [pack] });
    const error = await run(below);
    expect(reached).toEqual(["after a collected failure"]);
    expect(error).toBeInstanceOf(EnsureAggregateError);
    expect(error.failures.map((f: any) => [f.kind, f.matcher])).toEqual([["assertion", "toBe"], ["assertion", "toHaveStatus"]]);
  });
});

describe("a matcher's own noun for its subject", () => {
  const toBeApplied = defineMatcher({
    subject: "the repair job",
    check: (actual: string) => ({ pass: actual === "applied" }),
  });
  const declaration = { assertions: { matchers: { toBeApplied } } };

  it("names the subject of a failure, unless the chain says one with `as`", async () => {
    const named = await failure(() => inStep(({ ensure }) => ensure("failed").toBeApplied(), declaration));
    expect(named).toMatchObject({ label: "the repair job" });
    const said = await failure(() => inStep(({ ensure }) => ensure("failed").as("the second job").toBeApplied(), declaration));
    expect(said).toMatchObject({ label: "the second job" });
  });

  it("is refused unless it is a non-empty string", () => {
    expect(() => defineMatcher({ subject: " ", check: () => ({ pass: true }) })).toThrow(SuiteTreeError);
  });
});

describe("an asynchronous matcher of the node, awaited", () => {
  const ran: string[] = [];
  const declaration = { assertions: { matchers: { toBeSoon } } };
  beforeEach(() => {
    ran.length = 0;
  });

  it("fails at the await: the next line does not run", async () => {
    const error = await failure(() =>
      inStep(async ({ ensure }) => {
        await ensure(30).toBeSoon();
        ran.push("next line");
      }, declaration)
    );
    expect(error).toBeInstanceOf(EnsureError);
    expect(ran).toEqual([]);
  });

  it("lets the step go on when it passes, with a plain chain to follow", async () => {
    await inStep(async ({ ensure }) => {
      (await ensure(3).toBeSoon()).toBe(3);
      await ensure(30).not.toBeSoon();
    }, declaration);
  });

  it("fails at the await of a later link too, in a hard node and a soft one", async () => {
    for (const mode of ["hard", "soft"]) {
      ran.length = 0;
      const error = await failure(() =>
        inStep(
          async ({ ensure }) => {
            await ensure(30).toBeSoon().toBe(30);
            ran.push("next line");
          },
          { assertions: { ...declaration.assertions, mode } }
        )
      );
      expect(error.message).toContain("toBeSoon");
      expect(ran).toEqual(mode === "soft" ? ["next line"] : []);
    }
    await inStep(async ({ ensure }) => void (await ensure(3).toBeSoon().toBe(3)), declaration);
  });

  it("waits for a thenable that is not a Promise", async () => {
    const toBeLater = defineMatcher({
      check: (actual: number) => ({
        then: (done: (verdict: { pass: boolean }) => unknown, failed: (error: unknown) => unknown) =>
          Promise.resolve({ pass: actual < 10 }).then(done, failed),
      }) as PromiseLike<{ pass: boolean }>,
    });
    await inStep(async ({ ensure }) => void (await ensure(3).toBeLater()), { assertions: { matchers: { toBeLater } } });
    const error = await failure(() => inStep(({ ensure }) => void ensure(30).toBeLater(), { assertions: { matchers: { toBeLater } } }));
    expect(error).toBeInstanceOf(EnsureError);
  });

  it("is listed once in a soft node, and the step goes on", async () => {
    const error = await failure(() =>
      inStep(
        async ({ ensure }) => {
          await ensure(30).toBeSoon();
          ran.push("next line");
          ensure(1).toBe(2);
        },
        { ...declaration, assertions: { ...declaration.assertions, mode: "soft" } }
      )
    );
    expect(error).toBeInstanceOf(EnsureAggregateError);
    expect(error.failures).toHaveLength(2);
    expect(ran).toEqual(["next line"]);
  });

  it("exposes `check`, so a matcher can compose another", () => {
    expect(typeof (toBeEven as unknown as { check: unknown }).check).toBe("function");
    expect(toBeEven.check(2).pass).toBe(true);
  });
});
