import { EnsureError } from "@autometa/assertions";
import { clearSecrets } from "@autometa/env";
import { runInStepScope } from "@autometa/executor";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SuiteTreeError, defineFacet, defineMatcher, defineSuite, fixture, getRegistry, override, packageFixture, readNode, resetRegistry } from "../index";
import { createTreeEnvironment } from "../executor";
import type { HookRegistration, NodeMeta, StepRegistration } from "../registry";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * A package fixture that brings assertions (D-101 2.1 and 2.2): `packageFixture(factory, { assertions: { from, matchers,
 * facets } })`. The node that declares the fixture, and every node below it, has the matchers and facets as if it had declared
 * them. Nothing here is HTTP: the matchers and the facet are small stand-ins.
 */

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);

const build = (node: unknown): { steps: { handler: (world: unknown, ...args: unknown[]) => unknown }[] } => {
  const meta = readNode(node) as NodeMeta;
  const registrations = getRegistry().registrations;
  return createTreeEnvironment({
    feature: { name: "Feature", tags: [], uri: "features/test.feature" },
    node: meta.path,
    chain: chainOf(meta),
    steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
    hooks: registrations.filter((entry) => entry.kind === "hook") as HookRegistration[],
  }) as never;
};

/** Runs a step that is registered on `node`, the way the executor does. */
const runOn = async (node: any, body: (world: Record<string, any>) => unknown): Promise<void> => {
  const before = getRegistry().registrations.length;
  node.Given(`a check ${before}`, body as never);
  const { steps } = build(node);
  const step = steps[steps.length - 1];
  await runInStepScope(async () => step?.handler({}));
};

const failure = async (run: () => unknown): Promise<any> => {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("expected a failure");
};

const refusal = (run: () => unknown): SuiteTreeError => {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(SuiteTreeError);
    return error as SuiteTreeError;
  }
  throw new Error("expected the declaration to be refused");
};

const metaOf = (node: unknown): NodeMeta => readNode(node) as NodeMeta;

const toBeEven = defineMatcher({ check: (actual: number) => ({ pass: actual % 2 === 0 }) });
const toBeOdd = defineMatcher({ check: (actual: number) => ({ pass: actual % 2 === 1 }) });
const till = defineFacet(({ ensure }) => ({ takings: (amount: number) => ensure(amount).toBeGreaterThan(0) }));
const other = defineFacet(() => ({ other: () => 1 }));

const bringing = (from: string, matchers: object = { toBeEven }, facets: object = { till }) => ({
  assertions: { from, matchers, facets },
});

beforeEach(() => {
  resetRegistry();
  clearSecrets();
});
afterEach(() => clearSecrets());

describe("what a package fixture brings", () => {
  it("is on the chain of the node that declares it, as a matcher, on `is`, and as a facet", async () => {
    const root = defineSuite({ fixtures: ({ packageFixture: pkg }: any) => ({ till: pkg(() => ({ open: true }), bringing("@acme/till")) }) } as never);
    await runOn(root, ({ ensure, is, till: fixtureValue }) => {
      expect(fixtureValue).toEqual({ open: true });
      ensure(4).toBeEven();
      ensure.not.till.takings(0);
      ensure({ n: 6 }).toMatchObject({ n: is.toBeEven() });
    });
    const error = await failure(() => runOn(root, ({ ensure }) => ensure(3).toBeEven()));
    expect(error).toBeInstanceOf(EnsureError);
    expect((await failure(() => runOn(root, ({ ensure }) => ensure.till.takings(0)))).name).toBe("EnsureError");
  });

  it("is inherited by the groups and modules below, and not by a sibling that has no fixture", async () => {
    const root = defineSuite();
    const api = root.group("api", { fixtures: ({ packageFixture: pkg }: any) => ({ till: pkg(() => 1, bringing("@acme/till")) }) } as never);
    const orders = api.module("orders");
    const sibling = root.group("sibling");
    await runOn(api, ({ ensure }) => ensure(2).toBeEven());
    await runOn(orders, ({ ensure }) => ensure.till.takings(1));
    const missing = await failure(() => runOn(sibling, ({ ensure }) => ensure(2).toBeEven()));
    expect(missing).toBeInstanceOf(TypeError);
    expect(metaOf(sibling).own.matchers).toEqual({});
    expect(metaOf(orders).own.brought).toEqual([]);
  });

  it("is the same objects the package gave, in own.matchers and own.facets beside the node's own", () => {
    const root = defineSuite({
      assertions: { matchers: { toBeOdd } },
      fixtures: ({ packageFixture: pkg }: any) => ({ till: pkg(() => 1, bringing("@acme/till")) }),
    } as never);
    const own = metaOf(root).own;
    expect(Object.keys(own.matchers)).toEqual(["toBeOdd", "toBeEven"]);
    expect(own.matchers["toBeEven"]).toBe(toBeEven);
    expect(own.facets["till"]).toBe(till);
  });

  it("lists where each name came from, for the collector", () => {
    const root = defineSuite({
      assertions: { matchers: { toBeOdd } },
      fixtures: ({ packageFixture: pkg }: any) => ({ till: pkg(() => 1, bringing("@acme/till")), plain: pkg(() => 2) }),
    } as never);
    expect(root.decl.own.matchers).toEqual(["toBeOdd", "toBeEven"]);
    expect(root.decl.own.facets).toEqual(["till"]);
    expect(root.decl.own.brought).toEqual({ till: { from: "@acme/till", matchers: ["toBeEven"], facets: ["till"] } });
    const own = metaOf(root).own;
    expect(own.brought).toEqual([{ fixture: "till", from: "@acme/till", matchers: { toBeEven }, facets: { till } }]);
    expect(defineSuite().decl.own.brought).toEqual({});
  });

  it("brings from a fixture in any layer, with any scope, and the key and scope do not matter", () => {
    const root = defineSuite({
      fixtures: ({ layers, packageFixture: pkg }: any) =>
        layers(
          { first: () => 1 },
          { client: pkg(() => 2, { scope: "worker", assertions: { from: "@acme/till", matchers: { toBeEven } } }) }
        ),
    } as never);
    expect(Object.keys(metaOf(root).own.matchers)).toEqual(["toBeEven"]);
    expect(metaOf(root).own.fixtures.map((entry) => [entry.name, entry.scope])).toEqual([["first", "scenario"], ["client", "worker"]]);
    const module = packageFixture(() => 3, { assertions: { from: "@acme/till", facets: { till } } });
    expect(Object.keys(metaOf(defineSuite({ fixtures: () => ({ any: module }) } as never)).own.facets)).toEqual(["till"]);
  });

  it("is kept when a node below overrides the fixture: the override brings nothing, and what was brought stays", async () => {
    const root = defineSuite({ fixtures: ({ packageFixture: pkg }: any) => ({ till: pkg(() => 1, bringing("@acme/till")) }) } as never);
    const admin = root.group("admin", { fixtures: ({ override: replace }: any) => ({ till: replace(() => 2) }) } as never);
    await runOn(admin, ({ ensure, till: fixtureValue }) => {
      expect(fixtureValue).toBe(2);
      ensure(2).toBeEven();
      ensure.till.takings(1);
    });
    expect(metaOf(admin).own.brought).toEqual([]);
    expect(metaOf(admin).own.matchers).toEqual({});
  });
});

describe("a name brought twice, or already there (D-101 2.2)", () => {
  it("1. by two fixtures of the same package: the first stays, silently", () => {
    const copy = defineMatcher({ check: (actual: number) => ({ pass: actual % 2 === 0 }) });
    const root = defineSuite({
      fixtures: ({ packageFixture: pkg }: any) => ({
        first: pkg(() => 1, bringing("@acme/till", { toBeEven })),
        second: pkg(() => 2, bringing("@acme/till", { toBeEven: copy }, {})),
      }),
    } as never);
    expect(metaOf(root).own.matchers["toBeEven"]).toBe(toBeEven);
    expect(root.decl.own.brought).toEqual({ first: { from: "@acme/till", matchers: ["toBeEven"], facets: ["till"] } });
  });

  it("1. by a fixture below another of the same package, even a copy of the package: nothing is added again", () => {
    const copy = defineMatcher({ check: (actual: number) => ({ pass: actual % 2 === 0 }) });
    const root = defineSuite({ fixtures: ({ packageFixture: pkg }: any) => ({ a: pkg(() => 1, bringing("@acme/till")) }) } as never);
    const group = root.group("g", { fixtures: ({ packageFixture: pkg }: any) => ({ b: pkg(() => 2, bringing("@acme/till", { toBeEven: copy })) }) } as never);
    expect(metaOf(group).own.matchers).toEqual({});
    expect(group.decl.own.matchers).toEqual([]);
    expect(group.decl.own.brought).toEqual({});
  });

  it("2. and the node declares the same value: one matcher, silently", () => {
    const root = defineSuite({
      assertions: { matchers: { toBeEven }, facets: { till } },
      fixtures: ({ packageFixture: pkg }: any) => ({ a: pkg(() => 1, bringing("@acme/till")) }),
    } as never);
    expect(root.decl.own.matchers).toEqual(["toBeEven"]);
    expect(root.decl.own.brought).toEqual({});
  });

  it("2. and an ancestor declares the same value: one matcher, silently", () => {
    const root = defineSuite({ assertions: { matchers: { toBeEven }, facets: { till } } });
    const group = root.group("g", { fixtures: ({ packageFixture: pkg }: any) => ({ a: pkg(() => 1, bringing("@acme/till")) }) } as never);
    expect(group.decl.own.matchers).toEqual([]);
    expect(group.decl.own.facets).toEqual([]);
  });

  it("3. and the node declares a different value: AM2502, with the way out", () => {
    const error = refusal(() =>
      defineSuite({
        assertions: { matchers: { toBeEven: toBeOdd } },
        fixtures: ({ packageFixture: pkg }: any) => ({ till: pkg(() => 1, bringing("@acme/till")) }),
      } as never)
    );
    expect(error.code).toBe("AM2502");
    expect(error.message).toContain('the fixture "till" (from "@acme/till") brings the matcher "toBeEven"');
    expect(error.message).toContain('the declaration of "root" has it, as a different matcher');
    expect(error.message).toContain("drop it from assertions.matchers there: the fixture brings it");
  });

  it("3. and an ancestor declares a different value: AM2502, for a facet too", () => {
    const root = defineSuite({ assertions: { facets: { till: other } } });
    const error = refusal(() => root.group("g", { fixtures: ({ packageFixture: pkg }: any) => ({ till: pkg(() => 1, bringing("@acme/till")) }) } as never));
    expect(error.code).toBe("AM2502");
    expect(error.message).toContain('brings the facet "till"');
    expect(error.message).toContain('the declaration of "root" has it, as a different facet');
    expect(error.message).toContain("drop it from assertions.facets there");
  });

  it("4. by two packages on one node: AM2502, naming both", () => {
    const error = refusal(() =>
      defineSuite({
        fixtures: ({ packageFixture: pkg }: any) => ({
          first: pkg(() => 1, bringing("@acme/till", { toBeEven }, {})),
          second: pkg(() => 2, bringing("@acme/shelf", { toBeEven }, {})),
        }),
      } as never)
    );
    expect(error.code).toBe("AM2502");
    expect(error.message).toContain('the fixture "second" (from "@acme/shelf") brings the matcher "toBeEven"');
    expect(error.message).toContain('the fixture "first" of "root" (from "@acme/till") has it');
    expect(error.message).toContain("brought by another package");
  });

  it("4. by two packages, one above the other", () => {
    const root = defineSuite({ fixtures: ({ packageFixture: pkg }: any) => ({ a: pkg(() => 1, bringing("@acme/till")) }) } as never);
    const error = refusal(() => root.group("g", { fixtures: ({ packageFixture: pkg }: any) => ({ b: pkg(() => 2, bringing("@acme/shelf", {}, { till })) }) } as never));
    expect(error.code).toBe("AM2502");
    expect(error.message).toContain('brings the facet "till"');
    expect(error.message).toContain('the fixture "a" of "root" (from "@acme/till") has it');
  });

  it("5. a node below one that has it brought cannot declare it: it is inherited, and says where it came from", () => {
    const root = defineSuite({ fixtures: ({ packageFixture: pkg }: any) => ({ till: pkg(() => 1, bringing("@acme/till")) }) } as never);
    const matcher = refusal(() => root.group("g", { assertions: { matchers: { toBeEven } } } as never));
    expect(matcher.code).toBe("AM2502");
    expect(matcher.message).toContain('"toBeEven" is inherited. A matcher cannot be replaced; pick another name.');
    expect(matcher.message).toContain('It was brought by the fixture "till" of "root" (from "@acme/till").');
    const facet = refusal(() => root.group("g", { assertions: { facets: { till } } } as never));
    expect(facet.message).toContain('"till" is inherited. A facet cannot be replaced; pick another name.');
    expect(facet.message).toContain("It was brought by the fixture");
  });
});

describe("names a package fixture may not bring", () => {
  it("a matcher named like a member of the chain, and a facet named like a member of ensure", () => {
    expect(refusal(() => packageFixture(() => 1, { assertions: { from: "x", matchers: { not: toBeEven } } } as never)).message).toContain(
      'assertions.matchers: "not" is a member of every ensure(...) chain'
    );
    for (const name of ["soft", "all", "eventually", "not", "always", "world"]) {
      expect(refusal(() => packageFixture(() => 1, { assertions: { from: "x", facets: { [name]: till } } } as never)).message).toContain(
        `assertions.facets: "${name}" is reserved by ensure`
      );
    }
  });

  it("brings `http`, which a node cannot declare itself", () => {
    const http = defineFacet(() => ({ last: () => 1 }));
    const root = defineSuite({ fixtures: ({ packageFixture: pkg }: any) => ({ http: pkg(() => 1, { assertions: { from: "@autometa/http", facets: { http } } }) }) } as never);
    expect(metaOf(root).own.facets["http"]).toBe(http);
    expect(refusal(() => defineSuite({ assertions: { facets: { http } } } as never)).message).toContain('"http" is reserved by ensure');
  });
});

describe("the assertions option", () => {
  it("needs `from`, a name that is not empty", () => {
    for (const assertions of [{ matchers: { toBeEven } }, { from: "", matchers: { toBeEven } }, { from: 1 }, { from: "  " }]) {
      const error = refusal(() => packageFixture(() => 1, { assertions } as never));
      expect(error.code).toBe("AM2502");
      expect(error.message).toContain("assertions needs `from`");
    }
  });

  it("takes defineMatcher values and defineFacet values, and no other keys", () => {
    expect(refusal(() => packageFixture(() => 1, { assertions: { from: "x", matchers: { toBeEven: () => true } } } as never)).message).toContain(
      "assertions.matchers.toBeEven is not a matcher: build it with defineMatcher(...)"
    );
    expect(refusal(() => packageFixture(() => 1, { assertions: { from: "x", facets: { till: { takings: () => 1 } } } } as never)).message).toContain(
      "assertions.facets.till is not a facet: build it with defineFacet"
    );
    expect(refusal(() => packageFixture(() => 1, { assertions: { from: "x", mode: "soft" } } as never)).message).toContain('unknown key "mode"');
    for (const assertions of [undefined, null, 3, [], { from: "x", matchers: 1 }, { from: "x", facets: [] }]) {
      expect(refusal(() => packageFixture(() => 1, { assertions } as never)).code).toBe("AM2502");
    }
  });

  it("is refused on fixture(...) and override(...): only a package fixture brings assertions", () => {
    for (const call of [
      () => fixture(() => 1, { scope: "worker", assertions: { from: "x", matchers: { toBeEven } } } as never),
      () => fixture(() => 1, { assertions: { from: "x" } } as never),
      () => override(() => 1, { scope: "run", assertions: { from: "x" } } as never),
    ]) {
      const error = refusal(call);
      expect(error.code).toBe("AM2502");
      expect(error.message).toContain("only a package fixture brings assertions");
      expect(error.message).toContain("Declare yours in the node's `assertions`");
    }
  });

  it("keeps the scenario scope when there is none, and takes the scope it is given", () => {
    const records = (node: unknown) => metaOf(node).own.fixtures.map((entry) => [entry.name, entry.scope, entry.space]);
    const root = defineSuite({
      fixtures: ({ packageFixture: pkg }: any) => ({
        a: pkg(() => 1, { assertions: { from: "x", matchers: { toBeEven } } }),
        b: pkg(() => 2, { scope: "run", assertions: { from: "x", facets: { till } } }),
      }),
    } as never);
    expect(records(root)).toEqual([["a", "scenario", "top"], ["b", "run", "top"]]);
    expect(refusal(() => packageFixture(() => 1, { scope: "daily", assertions: { from: "x" } } as never)).message).toContain("scope is one of");
  });

  it("brings nothing when it has nothing to bring, and a package fixture with no option is as it was", () => {
    const root = defineSuite({
      fixtures: ({ packageFixture: pkg }: any) => ({ a: pkg(() => 1, { assertions: { from: "x" } }), b: pkg(() => 2), c: pkg(() => 3, { scope: "worker" }) }),
    } as never);
    expect(metaOf(root).own.matchers).toEqual({});
    expect(root.decl.own.brought).toEqual({});
    expect(metaOf(root).own.fixtures.map((entry) => entry.brings !== undefined)).toEqual([true, false, false]);
  });
});
