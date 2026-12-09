import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { EnsureAggregateError, EnsureError, ensure as importedEnsure } from "@autometa/assertions";
import { clearSecrets, defineEnv, e } from "@autometa/env";
import { runInStepScope } from "@autometa/executor";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SuiteTreeError, defineMatcher, defineSuite, getRegistry, readNode, resetRegistry } from "../index";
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
    await inStep(({ ensure }) => received.push(ensure.status.is(200)), { assertions: { facets: { status: { is: (code: number) => code } } } });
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

  it("collects in the executor's own step scope too, with the node's matchers and `.value`", async () => {
    const error = await failure(() =>
      inStep(
        ({ ensure }) => {
          ensure(3).toBeEven();
          const shown = ensure(5).toBeGreaterThan(9).value;
          expect(shown).toBe(5);
          ensure.soft(1).toBe(2);
        },
        { assertions: { mode: "soft", matchers: { toBeEven } } }
      )
    );
    expect(error).toBeInstanceOf(EnsureAggregateError);
    expect(error.failures.map((entry: { matcher: string }) => entry.matcher)).toEqual(["toBeEven", "toBeGreaterThan", "toBe"]);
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

describe("names a node cannot take", () => {
  it("refuses a matcher named like a member of every chain, with AM2502", () => {
    for (const name of ["not", "value", "resolves", "tap"]) {
      expect(() => defineSuite({ assertions: { matchers: { [name]: toBeEven } } })).toThrow(/AM2502.*member of every ensure/);
    }
  });

  it("refuses a facet named like a member of ensure, with AM2502", () => {
    for (const name of ["soft", "all", "eventually", "not"]) {
      expect(() => defineSuite({ assertions: { facets: { [name]: {} } } })).toThrow(/AM2502.*member of ensure itself/);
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
