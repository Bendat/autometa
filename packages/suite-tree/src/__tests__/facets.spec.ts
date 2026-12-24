import { EnsureAggregateError, EnsureError } from "@autometa/assertions";
import { clearSecrets } from "@autometa/env";
import { runInStepScope } from "@autometa/executor";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SuiteTreeError, defineFacet, defineMatcher, defineSuite, getRegistry, readNode, resetRegistry } from "../index";
import { createTreeEnvironment } from "../executor";
import { endEpoch, epochOf } from "../fixture-runtime";
import type { HookRegistration, NodeMeta, StepRegistration } from "../registry";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Facets (D-95 1.7 and 6.10): `defineFacet((ctx) => ({ ...methods }))` is the one way to declare one. `ensure.<facet>` is the
 * factory's result with `isNot: false`, `ensure.not.<facet>` with `isNot: true`, and under `not` the context's `ensure` is
 * already negated. The factory runs once for each world and polarity, lazily.
 */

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
const inStep = (body: (world: Record<string, any>) => unknown, declaration: object): Promise<unknown> => {
  resetRegistry();
  const root = defineSuite(declaration);
  root.Given("a check", body as never);
  return runInStepScope(async () => build(root).steps[0]?.handler({}));
};

/** A facet written on the context's `ensure`, with no code of its own for `not`. */
const equals = defineFacet(({ ensure }) => ({
  value: (actual: number, expected: number) => ensure(actual).toBe(expected),
}));

beforeEach(() => {
  resetRegistry();
  clearSecrets();
});
afterEach(() => clearSecrets());

describe("declaring a facet", () => {
  it("defineFacet makes a facet, and needs a factory", () => {
    expect(equals.kind).toBe("facet");
    expect(() => defineFacet(undefined as never)).toThrow(/AM2502.*defineFacet needs a function/);
  });

  it("refuses a plain object, with AM2502 and the way to write it", () => {
    for (const plain of [{}, { is: (code: number) => code }]) {
      const error = (() => {
        try {
          defineSuite({ assertions: { facets: { status: plain } } } as never);
        } catch (thrown) {
          return thrown as SuiteTreeError;
        }
        throw new Error("expected the declaration to fail");
      })();
      expect(error).toBeInstanceOf(SuiteTreeError);
      expect(error.code).toBe("AM2502");
      expect(error.message).toContain('assertions.facets.status is not a facet');
      expect(error.message).toContain("defineFacet");
    }
  });

  it("refuses a plain object on a group too", () => {
    const root = defineSuite();
    expect(() => root.group("a", { assertions: { facets: { status: { is: () => 1 } } } } as never)).toThrow(/AM2502.*defineFacet/);
  });

  it("refuses the names of ensure, inherited names, and a factory that returns no object", async () => {
    for (const name of ["soft", "all", "eventually", "not", "always", "world", "http"]) {
      expect(() => defineSuite({ assertions: { facets: { [name]: equals } } })).toThrow(/AM2502.*reserved by ensure/);
    }
    const root = defineSuite({ assertions: { facets: { equals } } });
    expect(() => root.group("a", { assertions: { facets: { equals } } } as never)).toThrow(/AM2502.*inherited/);
    const error = await failure(() => inStep(({ ensure }) => ensure.broken, { assertions: { facets: { broken: defineFacet(() => 5 as never) } } }));
    expect(error).toBeInstanceOf(SuiteTreeError);
    expect(error.message).toContain('The facet "broken" returned 5');
  });
});

describe("ensure.<facet> and ensure.not.<facet>", () => {
  const declaration = { assertions: { facets: { equals } } };

  it("is the facet as written, and passes when the check does", async () => {
    await inStep(({ ensure }) => ensure.equals.value(2, 2), declaration);
    const error = await failure(() => inStep(({ ensure }) => ensure.equals.value(2, 3), declaration));
    expect(error).toBeInstanceOf(EnsureError);
    expect(error.actual).toBe(2);
  });

  it("negates a facet written on `ctx.ensure`: passes where the positive fails, and the reverse", async () => {
    await inStep(({ ensure }) => ensure.not.equals.value(2, 3), declaration);
    const error = await failure(() => inStep(({ ensure }) => ensure.not.equals.value(2, 2), declaration));
    expect(error).toBeInstanceOf(EnsureError);
    expect(error.message).toContain("not to be strictly equal");
  });

  it("hands `isNot` to the factory: false for `ensure.<facet>`, true under `not`", async () => {
    const polarity = defineFacet(({ isNot }) => ({ isNot }));
    const seen: boolean[] = [];
    await inStep(({ ensure }) => seen.push(ensure.polarity.isNot, ensure.not.polarity.isNot), { assertions: { facets: { polarity } } });
    expect(seen).toEqual([false, true]);
  });

  it("serves a check written by hand with `isNot`", async () => {
    const lists = defineFacet(({ isNot }) => ({
      isEmpty: (list: readonly unknown[]) => {
        if ((list.length === 0) === isNot) {
          throw new Error(`expected the list ${isNot ? "not " : ""}to be empty`);
        }
      },
    }));
    const lists_ = { assertions: { facets: { lists } } };
    await inStep(({ ensure }) => {
      ensure.lists.isEmpty([]);
      ensure.not.lists.isEmpty([1]);
    }, lists_);
    expect((await failure(() => inStep(({ ensure }) => ensure.lists.isEmpty([1]), lists_))).message).toBe("expected the list to be empty");
    expect((await failure(() => inStep(({ ensure }) => ensure.not.lists.isEmpty([]), lists_))).message).toBe("expected the list not to be empty");
  });

  it("keeps `ensure.always` out of the negation, for a precondition", async () => {
    const guarded = defineFacet(({ ensure }) => ({
      value: (actual: number | undefined, expected: number) => ensure(ensure.always(actual).toBeDefined().value as number).toBe(expected),
    }));
    const declared = { assertions: { facets: { guarded } } };
    await inStep(({ ensure }) => ensure.not.guarded.value(1, 2), declared);
    // `undefined` fails the precondition under `not` as it does outside it: only the check after it is inverted
    const error = await failure(() => inStep(({ ensure }) => ensure.not.guarded.value(undefined, 2), declared));
    expect(error).toBeInstanceOf(EnsureError);
    expect(error.message).not.toContain(".not.toBeDefined");
  });

  describe("a chain a facet method returns", () => {
    type Reply = { readonly status: 200; readonly data: string[] } | { readonly status: 500; readonly error: string };
    const failed: Reply = { status: 500, error: "boom" };
    const ok: Reply = { status: 200, data: ["a"] };
    const toHaveStatus = defineMatcher({ check: (actual: { readonly status: number }, expected: number) => ({ pass: actual.status === expected, actual: actual.status, expected }) });
    const reply = defineFacet(({ ensure }) => ({
      of: (subject: unknown) => ensure(subject),
      defined: (subject: unknown) => ensure(subject).toBeDefined().value,
      always: (subject: unknown) => ensure.always(subject).toBeDefined().value,
    }));
    const hard = { assertions: { matchers: { toHaveStatus }, facets: { reply } } };
    const soft = { assertions: { mode: "soft" as const, matchers: { toHaveStatus }, facets: { reply } } };

    it("is the negated chain under `not`: it passes when the check does not hold, and `.value` is that subject", async () => {
      for (const declaration of [hard, soft]) {
        let value: unknown = "unset";
        await inStep(({ ensure }) => { value = ensure.not.reply.of(failed).toHaveStatus(200).value; }, declaration);
        expect(value).toBe(failed);
        // a built-in that narrows does not narrow it either: the check passed because it did not hold
        let defined: unknown = "unset";
        await inStep(({ ensure }) => { defined = ensure.not.reply.of(undefined).toBeDefined().value; }, declaration);
        expect(defined).toBeUndefined();
      }
      const error = await failure(() => inStep(({ ensure }) => ensure.not.reply.of(ok).toHaveStatus(200), hard));
      expect(error).toBeInstanceOf(EnsureError);
      expect(error.message).toContain(".not.toHaveStatus(200)");
    });

    it("`.not` of that chain is the positive one", async () => {
      await inStep(({ ensure }) => ensure.not.reply.of(ok).not.toHaveStatus(200), hard);
      const error = await failure(() => inStep(({ ensure }) => ensure.not.reply.of(failed).not.toHaveStatus(200), hard));
      expect(error).toBeInstanceOf(EnsureError);
      expect(error.message).not.toContain(".not.");
    });

    it("a method written on `ensure.always` is not negated under `not`", async () => {
      let value: unknown = "unset";
      await inStep(({ ensure }) => { value = ensure.not.reply.always(1); }, hard);
      expect(value).toBe(1);
      expect(await failure(() => inStep(({ ensure }) => ensure.not.reply.always(undefined), hard))).toBeInstanceOf(EnsureError);
    });
  });

  it("is a member of every node below the one that declares it, and not of one above", async () => {
    resetRegistry();
    const root = defineSuite();
    const group = root.group("shop", { assertions: { facets: { equals } } });
    const module = group.module("orders");
    const seen: string[] = [];
    group.Given("a group step", ({ ensure }: any) => seen.push(typeof ensure.equals.value, typeof ensure.not.equals.value));
    module.Given("a module step", ({ ensure }: any) => seen.push(typeof ensure.equals.value, typeof ensure.not.equals.value));
    root.Given("a root step", ({ ensure }: any) => seen.push(typeof ensure.equals, typeof ensure.not.equals));
    await runInStepScope(async () => {
      await build(group).steps[0]?.handler({});
      await build(module).steps[1]?.handler({});
      await build(root).steps[2]?.handler({});
    });
    expect(seen).toEqual(["function", "function", "function", "function", "undefined", "undefined"]);
  });
});

describe("a facet's ensure follows the node's mode", () => {
  const soft = { assertions: { mode: "soft", facets: { equals } } };
  const hard = { assertions: { facets: { equals } } };

  it("collects in a soft node, under `not` too, and the step fails with all of them", async () => {
    const error = await failure(() =>
      inStep(({ ensure }) => {
        ensure.equals.value(1, 2);
        ensure.not.equals.value(3, 3);
        ensure.equals.value(4, 4);
        ensure.not.equals.value(5, 6);
      }, soft)
    );
    expect(error).toBeInstanceOf(EnsureAggregateError);
    expect(error.failures.map((entry: { error: { actual: unknown } }) => entry.error.actual)).toEqual([1, 3]);
  });

  it("stops at the first failure in a hard node", async () => {
    const error = await failure(() =>
      inStep(({ ensure }) => {
        ensure.not.equals.value(3, 3);
        ensure.equals.value(1, 2);
      }, hard)
    );
    expect(error).toBeInstanceOf(EnsureError);
    expect(error.actual).toBe(3);
  });

  it("collects in an ensure.all block of a hard node, with the facet's failures in it", async () => {
    const error = await failure(() =>
      inStep(async ({ ensure }) => {
        await ensure.all(async () => {
          ensure.equals.value(1, 2);
          ensure.not.equals.value(3, 3);
        });
      }, hard)
    );
    expect(error).toBeInstanceOf(EnsureAggregateError);
    expect(error.failures).toHaveLength(2);
  });
});

describe("ctx.world", () => {
  const worldOf = defineFacet(({ world }) => ({ world: () => world }));

  it("is the world of the step that reads the facet", async () => {
    let received: unknown;
    let facetWorld: unknown;
    await inStep((world) => {
      received = world;
      facetWorld = world["ensure"].worldOf.world();
    }, { assertions: { facets: { worldOf } } });
    expect(facetWorld).toBe(received);
  });

  it("is the same world under `not`", async () => {
    let same = false;
    await inStep((world) => {
      same = world["ensure"].not.worldOf.world() === world["ensure"].worldOf.world();
    }, { assertions: { facets: { worldOf } } });
    expect(same).toBe(true);
  });

  it("is the hook's world in a hook, and the step's in a step", async () => {
    resetRegistry();
    const root = defineSuite({ assertions: { facets: { worldOf } } });
    const seen: { hook?: unknown; hookFacet?: unknown; step?: unknown; stepFacet?: unknown } = {};
    root.Before((world: any) => {
      seen.hook = world;
      seen.hookFacet = world.ensure.worldOf.world();
    });
    root.Given("a step", (world: any) => {
      seen.step = world;
      seen.stepFacet = world.ensure.worldOf.world();
    });
    const built = build(root);
    await runInStepScope(async () => {
      await built.hooks[0]?.handler({ world: {} });
      await built.steps[0]?.handler({});
    });
    expect(seen.hookFacet).toBe(seen.hook);
    expect(seen.stepFacet).toBe(seen.step);
    expect(seen.hook).not.toBeUndefined();
  });

  it("is the world of the node the step runs on, when the facet is declared above it", async () => {
    resetRegistry();
    const root = defineSuite({ assertions: { facets: { worldOf } } });
    const module = root.group("shop").module("orders");
    let received: unknown;
    let facetWorld: unknown;
    module.Given("a step", (world: any) => {
      received = world;
      facetWorld = world.ensure.worldOf.world();
    });
    await runInStepScope(async () => build(module).steps[0]?.handler({}));
    expect(facetWorld).toBe(received);
  });

  it("gives the facet what the world has, such as a fixture of the node", async () => {
    const lifecycle = defineFacet(({ world }: { world: { app: { stages: string[] } } } & Record<string, any>) => ({
      stages: () => world.app.stages,
    }));
    let stages: unknown;
    await inStep(
      (world) => {
        stages = world["ensure"].lifecycle.stages();
      },
      {
        assertions: { facets: { lifecycle } },
        fixtures: ({ fixture }: any) => ({ stages: fixture(() => ["start"]) }),
      }
    );
    expect(stages).toEqual(["start"]);
  });
});

describe("when the factory runs", () => {
  const counting = (): { readonly facet: ReturnType<typeof defineFacet>; readonly calls: () => number } => {
    let calls = 0;
    const facet = defineFacet(() => {
      calls += 1;
      return { ok: () => true };
    });
    return { facet, calls: () => calls };
  };

  it("not before the facet is read", async () => {
    const { facet, calls } = counting();
    await inStep(({ ensure }) => void ensure(1).toBe(1), { assertions: { facets: { counted: facet } } });
    expect(calls()).toBe(0);
  });

  it("once for each polarity of a world, however often it is read", async () => {
    const { facet, calls } = counting();
    await inStep(({ ensure }) => {
      for (let read = 0; read < 3; read += 1) {
        ensure.counted.ok();
      }
      expect(calls()).toBe(1);
      for (let read = 0; read < 3; read += 1) {
        ensure.not.counted.ok();
      }
    }, { assertions: { facets: { counted: facet } } });
    expect(calls()).toBe(2);
  });

  it("once for each world: a second step of the same scenario shares it, another scenario builds its own", async () => {
    resetRegistry();
    const { facet, calls } = counting();
    const root = defineSuite({ assertions: { facets: { counted: facet } } });
    root.Given("one", ({ ensure }: any) => ensure.counted.ok());
    root.Given("two", ({ ensure }: any) => ensure.counted.ok());
    const built = build(root);
    const scenario = {};
    await runInStepScope(async () => {
      await built.steps[0]?.handler(scenario);
      await built.steps[1]?.handler(scenario);
    });
    expect(calls()).toBe(1);
    await runInStepScope(async () => built.steps[0]?.handler({}));
    expect(calls()).toBe(2);
  });

  it("builds a facet only for the world that reads it, and not the others of the same node", async () => {
    const { facet: first, calls: firstCalls } = counting();
    const { facet: second, calls: secondCalls } = counting();
    await inStep(({ ensure }) => ensure.one.ok(), { assertions: { facets: { one: first, two: second } } });
    expect([firstCalls(), secondCalls()]).toEqual([1, 0]);
  });
});

describe("a facet's matchers and built-ins (D-212)", () => {
  const toBeOnTheMenu = defineMatcher({ check: (drink: string) => ({ pass: drink === "Latte" }) });

  it("has the node's matchers on its `ensure`, negated under `not`, and not on `always`", async () => {
    const menu = defineFacet(({ ensure }) => ({
      has: (drink: string) => void (ensure(drink) as any).toBeOnTheMenu(),
      served: (drinks: string[]) => void (ensure(drinks) as any).toSatisfyAll((drink: any) => drink.toBeOnTheMenu()),
      always: (drink: string) => void (ensure.always(drink) as any).toBeOnTheMenu(),
    }));
    const declaration = { assertions: { matchers: { toBeOnTheMenu }, facets: { menu } } };
    await inStep(({ ensure }) => {
      ensure.menu.has("Latte");
      ensure.menu.served(["Latte"]);
      ensure.not.menu.has("Tea");
      ensure.not.menu.always("Latte");
    }, declaration);
    expect(await failure(() => inStep(({ ensure }) => ensure.not.menu.has("Latte"), declaration))).toBeInstanceOf(EnsureError);
  });

  it("is handed the world's built-ins, which it need not declare", async () => {
    let seen: any;
    let world: any;
    const tools = defineFacet((context) => ({ take: () => (seen = context) }));
    await inStep((given) => {
      world = given;
      given.ensure.tools.take();
    }, { assertions: { facets: { tools } } });
    for (const name of ["log", "attach", "unique", "run", "cleanup", "skip", "is"]) {
      expect(seen[name], name).toBe(world[name]);
    }
    expect(seen.scenario).toEqual(world.scenario);
    expect(seen.feature).toBe(world.feature);
  });
});

describe("a facet read outside a scenario (D-212)", () => {
  /** A `BeforeFeature` hook's world has no `attach`, `skip` or `scenario`, whatever a facet's context is typed as. */
  const inFeatureHook = (body: (world: Record<string, any>) => unknown, tools: object): Promise<unknown> => {
    resetRegistry();
    const root = defineSuite({ assertions: { facets: { tools: tools as never } } });
    root.BeforeFeature(body as never);
    return Promise.resolve(build(root).hooks[0]?.handler({ world: {} }));
  };

  const tools = defineFacet(({ attach, skip, scenario, log }) => ({
    nothing: () => void log("no scenario member is used"),
    attach: () => attach("note", "text"),
    skip: () => skip("later"),
    name: () => scenario.name,
    started: () => scenario.startedAt,
    spread: () => ({ ...scenario }),
  }));

  it("is built, and works, while it uses none of them", async () => {
    await inFeatureHook(({ ensure }) => ensure.tools.nothing(), tools);
  });

  it.each(["attach", "skip", "name", "started", "spread"])("says so when `%s` uses one, naming the facet and the member", async (method) => {
    const member = method === "attach" || method === "skip" ? method : "scenario";
    const error = await failure(() => inFeatureHook(({ ensure }) => ensure.tools[method](), tools));
    expect(error).toBeInstanceOf(SuiteTreeError);
    expect(error.code).toBe("AM2510");
    expect(error.message).toContain(`The facet "tools" used \`${member}\` outside a scenario, in a feature-scoped hook or fixture`);
  });
});

describe("a facet read in a process hook (D-212)", () => {
  afterEach(async () => {
    await endEpoch(epochOf()).catch(() => undefined);
  });

  const tools = defineFacet(({ attach, skip, scenario, feature, unique }) => ({
    attach: () => attach("note", "text"),
    skip: () => skip("later"),
    scenario: () => scenario.name,
    feature: () => feature.name,
    spread: () => ({ ...feature }),
    int: () => unique.int(),
    id: () => unique.id("order"),
  }));

  /** `BeforeAll` and `BeforeRun` run ahead of the first feature, on worlds of worker and run scope. */
  const inProcessHook = async (hook: "BeforeAll" | "BeforeRun", body: (world: Record<string, any>) => unknown): Promise<void> => {
    resetRegistry();
    const root = defineSuite({ assertions: { facets: { tools } } });
    root[hook](body as never);
    const built = build(root) as unknown as { environment: Record<string, any> };
    const hooks = built.environment["getPlan"]().hooksById as Map<string, { type: string; handler: (context: unknown) => unknown }>;
    for (const entry of hooks.values()) {
      if (entry.type === "beforeFeature") {
        await entry.handler({ world: {} });
      }
    }
  };

  it.each([
    ["BeforeAll", "attach", "attach", "worker"],
    ["BeforeAll", "skip", "skip", "worker"],
    ["BeforeAll", "scenario", "scenario", "worker"],
    ["BeforeAll", "feature", "feature", "worker"],
    ["BeforeAll", "spread", "feature", "worker"],
    ["BeforeRun", "attach", "attach", "run"],
    ["BeforeRun", "skip", "skip", "run"],
    ["BeforeRun", "scenario", "scenario", "run"],
    ["BeforeRun", "feature", "feature", "run"],
    ["BeforeRun", "int", "unique", "run"],
    ["BeforeRun", "id", "unique", "run"],
  ] as const)("in %s, `%s` says `%s` is not there, naming the %s scope", async (hook, method, member, scope) => {
    const error = await failure(() => inProcessHook(hook, ({ ensure }) => ensure.tools[method]()));
    expect(error.message).toContain(`AM2510: The facet "tools" used \`${member}\` outside a scenario, in a ${scope}-scoped hook or fixture`);
  });

  it("has `unique` in BeforeAll, as the worker's world does", async () => {
    let id: unknown;
    await inProcessHook("BeforeAll", ({ ensure }) => (id = ensure.tools.id()));
    expect(typeof id).toBe("string");
  });
});
