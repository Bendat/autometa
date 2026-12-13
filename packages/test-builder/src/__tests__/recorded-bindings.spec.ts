import { DiagnosticError } from "@autometa/errors";
import { describe, expect, it, vi } from "vitest";

import type { SimpleFeature, SimpleStep } from "../../../gherkin/src";
import { createExecutionAdapter, createScopes } from "../../../scopes/src";
import type { RecordedBindings, ScopeNode, StepDefinition } from "../../../scopes/src/types";
import { buildTestPlan } from "../build-test-plan";
import { RecordedBindingError } from "../recorded-bindings";

interface World {
  readonly output?: unknown;
}

const step = (keyword: string, text: string, line: number): SimpleStep => ({
  id: `step-${line}`,
  keyword,
  text,
  location: { line, column: 5 },
});

const featureOf = (steps: SimpleStep[]): SimpleFeature => ({
  id: "feature-1",
  keyword: "Feature",
  language: "en",
  name: "Cart",
  description: "",
  tags: [],
  elements: [
    {
      id: "scenario-1",
      keyword: "Scenario",
      name: "adds a coffee",
      description: "",
      tags: [],
      steps,
      location: { line: 3, column: 3 },
    },
  ],
  comments: [],
  location: { line: 1, column: 1 },
  uri: "features/cart.feature",
});

/** Two definitions that both match "the customer adds a coffee": the first registered, then a narrower one. */
const setup = () => {
  const broad = vi.fn();
  const narrow = vi.fn();
  const scopes = createScopes<World>();
  scopes.feature("Cart", () => {
    scopes.scenario("adds a coffee", () => {
      scopes.when(/the customer adds a (.*)/, broad);
      scopes.when(/the customer adds a coffee/, narrow);
    });
  });
  const adapter = createExecutionAdapter(scopes.plan());
  const [featureScope] = adapter.features;
  if (!featureScope) {
    throw new Error("no feature scope");
  }
  const definitions: StepDefinition<World>[] = [];
  const collect = (scope: ScopeNode<World>): void => {
    definitions.push(...scope.steps);
    scope.children.forEach(collect);
  };
  collect(featureScope);
  const idOf = (pattern: string): string => {
    const found = definitions.find((definition) => String(definition.expression).includes(pattern));
    if (!found) {
      throw new Error(`no definition ${pattern}`);
    }
    return found.id;
  };
  return { adapter, featureScope, idOf, broad, narrow };
};

const withBindings = (scope: ScopeNode<World>, bindings: RecordedBindings): ScopeNode<World> => ({ ...scope, bindings });

describe("a feature scope with recorded bindings", () => {
  it("runs the definition the plan bound, not the first one that matches", () => {
    const { adapter, featureScope, idOf } = setup();
    const feature = featureOf([step("When", "the customer adds a coffee", 4)]);

    const matched = buildTestPlan({ feature, adapter, featureScope }).listExecutables()[0];
    expect(matched?.steps[0]?.id).toBe(idOf("(.*)"));

    const recorded = buildTestPlan({
      feature,
      adapter,
      featureScope: withBindings(featureScope, { lines: { 4: { step: idOf("adds a coffee") } } }),
    }).listExecutables()[0];
    expect(recorded?.steps[0]?.id).toBe(idOf("adds a coffee"));
  });

  it("reports a step the plan found no definition for as undefined, as a worker always has", () => {
    const { adapter, featureScope } = setup();
    const feature = featureOf([step("When", "the customer adds a coffee", 4)]);

    const [execution] = buildTestPlan({
      feature,
      adapter,
      featureScope: withBindings(featureScope, { lines: { 4: { step: null } } }),
    }).listExecutables();

    expect(execution?.steps[0]?.id).toContain("missing-step");
  });

  it("fails an undefined step with AM2101, a DiagnosticError whose message starts with the code", async () => {
    const { adapter, featureScope } = setup();
    const feature = featureOf([step("When", "the customer adds a coffee", 4)]);
    const [execution] = buildTestPlan({
      feature,
      adapter,
      featureScope: withBindings(featureScope, { lines: { 4: { step: null } } }),
    }).listExecutables();

    const failure = await Promise.resolve()
      .then(() => execution?.steps[0]?.handler({} as never, {} as never))
      .catch((error: unknown) => error as DiagnosticError);
    expect(failure).toBeInstanceOf(DiagnosticError);
    expect((failure as DiagnosticError).code).toBe("AM2101");
    expect((failure as Error).message).toMatch(/^AM2101: No step definition matched:\n\n'When the customer adds a coffee'\n\nin scenario 'adds a coffee' for feature 'Cart'\./u);
    // Nothing is out of scope here, so the message does not claim a definition exists elsewhere.
    expect((failure as Error).message).not.toContain("AM2103");
  });

  it("fails a step the plan found out of scope with the plan's own code and text, AM2103", async () => {
    const { adapter, featureScope } = setup();
    const feature = featureOf([step("When", "the customer adds a coffee", 4), step("When", "the customer adds a tea", 5)]);
    const outOfScope = {
      code: "AM2103",
      message:
        '"When the customer adds a coffee" (features/cart.feature:4) is defined, but not where a feature on "shop" can see it:\n' +
        '  - When "the customer adds a coffee" on "other" (src/groups/other/other.steps.ts:3)\n' +
        "Move the definition up to a node this feature's node is under, or put the feature under the node that defines it.",
    } as const;
    const [execution] = buildTestPlan({
      feature,
      adapter,
      featureScope: withBindings(featureScope, {
        lines: { 4: { step: null, outOfScope }, 5: { step: null } },
      }),
    }).listExecutables();

    const failure = await Promise.resolve()
      .then(() => execution?.steps[0]?.handler({} as never, {} as never))
      .catch((error: unknown) => error as DiagnosticError);
    expect(failure).toBeInstanceOf(DiagnosticError);
    expect((failure as DiagnosticError).code).toBe("AM2103");
    expect((failure as Error).message).toBe(`AM2103: ${outOfScope.message}`);
    // The next line has no out-of-scope record, so it is plainly undefined.
    const second = await Promise.resolve()
      .then(() => execution?.steps[1]?.handler({} as never, {} as never))
      .catch((error: unknown) => error as DiagnosticError);
    expect((second as DiagnosticError).code).toBe("AM2101");
  });

  it("picks an outline row's out-of-scope record by the row's text", async () => {
    const { adapter, featureScope, idOf } = setup();
    const feature = featureOf([step("When", "the customer adds a tea", 4)]);
    const outOfScope = { code: "AM2103", message: '"When the customer adds a tea" (features/cart.feature:4) is defined elsewhere' } as const;
    const [execution] = buildTestPlan({
      feature,
      adapter,
      featureScope: withBindings(featureScope, {
        lines: { 4: { rows: { "the customer adds a coffee": idOf("adds a coffee"), "the customer adds a tea": null }, outOfScope: { "the customer adds a tea": outOfScope } } },
      }),
    }).listExecutables();
    const failure = await Promise.resolve()
      .then(() => execution?.steps[0]?.handler({} as never, {} as never))
      .catch((error: unknown) => error as DiagnosticError);
    expect((failure as DiagnosticError).code).toBe("AM2103");
  });

  it("is AM1010 for a step the plan has no binding for, naming the manifest", () => {
    const { adapter, featureScope, idOf } = setup();
    const feature = featureOf([step("When", "the customer adds a coffee", 4), step("Then", "a receipt is printed", 5)]);

    const run = (): unknown =>
      buildTestPlan({
        feature,
        adapter,
        featureScope: withBindings(featureScope, {
          source: "/cache/manifests/abc/def.json",
          lines: { 4: { step: idOf("adds a coffee") } },
        }),
      });

    expect(run).toThrow(RecordedBindingError);
    try {
      run();
    } catch (error) {
      const failure = error as RecordedBindingError;
      expect(failure.code).toBe("AM1010");
      expect(failure.exitCode).toBe(3);
      expect(failure.line).toBe(5);
      expect(failure.uri).toBe("features/cart.feature");
      expect(failure.manifestPath).toBe("/cache/manifests/abc/def.json");
      expect(failure.message).toMatch(/^AM1010: .*records no binding for "Then a receipt is printed"/u);
      expect(failure.detail).toBe(failure.message.slice("AM1010: ".length));
      expect(failure).toBeInstanceOf(DiagnosticError);
    }
  });

  it("fails the one step with AM1018 when the recorded definition is not one this scenario has", async () => {
    const { adapter, featureScope } = setup();
    const feature = featureOf([step("When", "the customer adds a coffee", 4)]);

    const [execution] = buildTestPlan({
      feature,
      adapter,
      featureScope: withBindings(featureScope, {
        source: "/cache/manifests/abc/def.json",
        lines: { 4: { step: "from-another-group" } },
      }),
    }).listExecutables();

    // The feature registers; the scenario fails when it reaches the step, with the code.
    const [unbound] = execution?.steps ?? [];
    expect(unbound?.id).toContain("unbound-step");
    const failure = await Promise.resolve()
      .then(() => unbound?.handler({} as never, {} as never))
      .catch((error: unknown) => error as RecordedBindingError);
    expect(failure).toBeInstanceOf(RecordedBindingError);
    expect(failure).toMatchObject({ code: "AM1018", line: 4, manifestPath: "/cache/manifests/abc/def.json" });
    // A failure of a step has no exit code (D-115): the scenario fails, the run goes on.
    expect((failure as RecordedBindingError).exitCode).toBeUndefined();
    expect((failure as Error).message).toMatch(/from-another-group.*does not have it/u);
  });

  it("fails the step with AM1018 when the recorded definition does not match the step's text, as after an edit that moves lines", async () => {
    const { adapter, featureScope, idOf, narrow } = setup();
    const feature = featureOf([step("When", "the customer removes a coffee", 4)]);

    const [execution] = buildTestPlan({
      feature,
      adapter,
      featureScope: withBindings(featureScope, { lines: { 4: { step: idOf("adds a coffee") } } }),
    }).listExecutables();

    const [unbound] = execution?.steps ?? [];
    expect(unbound?.id).toContain("unbound-step");
    const failure = await Promise.resolve()
      .then(() => unbound?.handler({} as never, {} as never))
      .catch((error: unknown) => error as RecordedBindingError);
    expect((failure as Error).message).toMatch(/AM1018: .*does not match that text/u);
    expect(narrow).not.toHaveBeenCalled();
  });

  describe("the keyword of the step", () => {
    /** A Given and a Then that share one text, so only the keyword tells them apart. */
    const keywordSetup = () => {
      const given = vi.fn();
      const then = vi.fn();
      const scopes = createScopes<World>();
      scopes.feature("Cart", () => {
        scopes.scenario("adds a coffee", () => {
          scopes.given(/a customer exists/, given);
          scopes.then(/a customer exists/, then);
        });
      });
      const adapter = createExecutionAdapter(scopes.plan());
      const [featureScope] = adapter.features;
      if (!featureScope) {
        throw new Error("no feature scope");
      }
      const all: StepDefinition<World>[] = [];
      const collect = (scope: ScopeNode<World>): void => {
        all.push(...scope.steps);
        scope.children.forEach(collect);
      };
      collect(featureScope);
      const idOf = (keyword: string): string => (all.find((definition) => definition.keyword === keyword) as StepDefinition<World>).id;
      return { adapter, featureScope, idOf, given, then };
    };

    const stepsOf = (keywords: string[], bound: (idOf: (keyword: string) => string) => string) => {
      const { adapter, featureScope, idOf, given, then } = keywordSetup();
      const feature = featureOf(keywords.map((keyword, index) => step(keyword, "a customer exists", 4 + index)));
      const lines = Object.fromEntries(keywords.map((_keyword, index) => [4 + index, { step: bound(idOf) }]));
      const [execution] = buildTestPlan({ feature, adapter, featureScope: withBindings(featureScope, { lines }) }).listExecutables();
      return { steps: execution?.steps ?? [], idOf, given, then };
    };

    it("fails with AM1018 when a Given the manifest bound is now a Then, and runs nothing else in its place", async () => {
      // The manifest bound line 4 to the Given; the feature now says Then, and a Then with the same text exists.
      const { steps, given, then } = stepsOf(["Then"], (idOf) => idOf("Given"));
      expect(steps[0]?.id).toContain("unbound-step");
      const failure = await Promise.resolve()
        .then(() => steps[0]?.handler({} as never, {} as never))
        .catch((error: unknown) => error as RecordedBindingError);
      expect((failure as RecordedBindingError).code).toBe("AM1018");
      expect((failure as Error).message).toMatch(/is a Given step, but the step is now written with Then/u);
      expect(given).not.toHaveBeenCalled();
      expect(then).not.toHaveBeenCalled();
    });

    it("still runs the recorded Given for an And after a Given, which takes any keyword as the matcher does", () => {
      const { steps, idOf } = stepsOf(["Given", "And"], (ids) => ids("Given"));
      expect(steps.map((candidate) => candidate.id)).toEqual([idOf("Given"), idOf("Given")]);
    });

    it("still binds a * step, and a But step, to the recorded definition", () => {
      const { steps, idOf } = stepsOf(["*", "But"], (ids) => ids("Then"));
      expect(steps.map((candidate) => candidate.id)).toEqual([idOf("Then"), idOf("Then")]);
    });
  });

  describe("rows the selection excludes", () => {
    it("does not stop the file for a row the plan skipped, and fails that row if it does run", async () => {
      const { adapter, featureScope, idOf, narrow } = setup();
      const feature = featureOf([step("When", "the customer removes a coffee", 4)]);

      const [execution] = buildTestPlan({
        feature,
        adapter,
        featureScope: withBindings(featureScope, {
          source: "/cache/manifests/abc/def.json",
          lines: { 4: { rows: { "the customer adds a coffee": idOf("adds a coffee") }, skipped: ["the customer removes a coffee"] } },
        }),
      }).listExecutables();

      const [unbound] = execution?.steps ?? [];
      expect(unbound?.id).toContain("unbound-step");
      const failure = await Promise.resolve()
        .then(() => unbound?.handler({} as never, {} as never))
        .catch((error: unknown) => error as RecordedBindingError);
      expect((failure as RecordedBindingError).code).toBe("AM1018");
      expect((failure as Error).message).toMatch(/does not run this example row/u);
      expect(narrow).not.toHaveBeenCalled();
    });

    it("is still AM1010 for a row the plan neither bound nor skipped, which is a feature edited since", () => {
      const { adapter, featureScope, idOf } = setup();
      const feature = featureOf([step("When", "the customer removes a coffee", 4)]);

      expect(() =>
        buildTestPlan({
          feature,
          adapter,
          featureScope: withBindings(featureScope, {
            lines: { 4: { rows: { "the customer adds a coffee": idOf("adds a coffee") }, skipped: ["the customer adds a tea"] } },
          }),
        })
      ).toThrow(/AM1010/u);
    });
  });

  it("runs each example row's own definition for an outline step", () => {
    const scopes = createScopes<World>();
    scopes.feature("Cart", () => {
      scopes.scenarioOutline("adds a drink", () => {
        scopes.given(/a (.*) is in the cart/, vi.fn());
        scopes.given(/a tea is in the cart/, vi.fn());
      });
    });
    const adapter = createExecutionAdapter(scopes.plan());
    const [featureScope] = adapter.features;
    if (!featureScope) {
      throw new Error("no feature scope");
    }
    const all: StepDefinition<World>[] = [];
    const walk = (scope: ScopeNode<World>): void => {
      all.push(...scope.steps);
      scope.children.forEach(walk);
    };
    walk(featureScope);
    const broad = all.find((definition) => String(definition.expression).includes("(.*)"))?.id as string;
    const tea = all.find((definition) => String(definition.expression).includes("tea"))?.id as string;

    const template = step("Given", "a <drink> is in the cart", 5);
    const compiled = (id: string, drink: string, index: number) => ({
      id,
      keyword: "Scenario",
      name: `adds a ${drink}`,
      description: "",
      tags: [],
      steps: [{ ...template, text: `a ${drink} is in the cart` }],
      exampleIndex: index,
      exampleGroupId: "examples-1",
      scenarioOutlineId: "outline-1",
    });
    const feature = {
      ...featureOf([]),
      elements: [
        {
          id: "outline-1",
          keyword: "Scenario Outline",
          name: "adds a drink",
          description: "",
          tags: [],
          steps: [template],
          exampleGroups: [
            {
              id: "examples-1",
              keyword: "Examples",
              name: "",
              description: "",
              tags: [],
              tableHeader: ["drink"],
              tableBody: [["coffee"], ["tea"]],
              location: { line: 7, column: 5 },
            },
          ],
          compiledScenarios: [compiled("row-1", "coffee", 0), compiled("row-2", "tea", 1)],
          location: { line: 3, column: 3 },
        },
      ],
    } as unknown as SimpleFeature;

    const plan = buildTestPlan({
      feature,
      adapter,
      featureScope: withBindings(featureScope, {
        lines: { 5: { rows: { "a coffee is in the cart": broad, "a tea is in the cart": tea } } },
      }),
    });
    const ids = plan.listExecutables().map((execution) => execution.steps[0]?.id);
    expect(ids).toEqual([broad, tea]);
  });

  it("matches a step the plan marked unrecorded, as a worker always has", () => {
    const { adapter, featureScope, idOf } = setup();
    const feature = featureOf([step("When", "the customer adds a coffee", 4)]);

    const [execution] = buildTestPlan({
      feature,
      adapter,
      featureScope: withBindings(featureScope, { lines: { 4: { unrecorded: true } } }),
    }).listExecutables();

    expect(execution?.steps[0]?.id).toBe(idOf("(.*)"));
  });

  it("reports an unrecorded step nothing matches as undefined", () => {
    const { adapter, featureScope } = setup();
    const feature = featureOf([step("When", "the customer leaves", 4)]);

    const [execution] = buildTestPlan({
      feature,
      adapter,
      featureScope: withBindings(featureScope, { lines: { 4: { unrecorded: true } } }),
    }).listExecutables();

    expect(execution?.steps[0]?.id).toContain("missing-step");
  });

  it("names the manifest with forward slashes, whatever it was given", () => {
    const { adapter, featureScope } = setup();
    const feature = featureOf([step("When", "the customer adds a coffee", 4)]);

    try {
      buildTestPlan({
        feature,
        adapter,
        featureScope: withBindings(featureScope, { source: "C:\\cache\\manifests\\abc\\def.json", lines: {} }),
      });
      expect.unreachable("a step with no binding is AM1010");
    } catch (error) {
      const failure = error as RecordedBindingError;
      expect(failure.manifestPath).toBe("C:/cache/manifests/abc/def.json");
      expect(failure.message).toContain('the manifest at "C:/cache/manifests/abc/def.json"');
      expect(failure.message).not.toContain("\\");
    }
  });

  it("matches as before when no bindings were recorded", () => {
    const { adapter, featureScope, idOf } = setup();
    const feature = featureOf([step("When", "the customer adds a coffee", 4)]);

    const [execution] = buildTestPlan({ feature, adapter, featureScope }).listExecutables();
    expect(execution?.steps[0]?.id).toBe(idOf("(.*)"));
  });
});
