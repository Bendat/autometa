import { ParameterType, ParameterTypeRegistry } from "@cucumber/cucumber-expressions";
import { describe, expect, it } from "vitest";
import { formatDiagnosticError, isDiagnosticError } from "@autometa/errors";
import { createExecutionAdapter, createScopes } from "../../../scopes/src";
import type { SimpleFeature } from "../../../gherkin/src";
import { buildTestPlan } from "../build-test-plan";
import { withStringGroups } from "../internal/string-groups";
import { createDefaultParameterTypes, defineParameterType } from "@autometa/cucumber-expressions";

/** Two parameter types with one pattern: Cucumber's own RegExp matching throws for a group that matches it. */
const sharedTypes = (): ParameterTypeRegistry => {
  const registry = new ParameterTypeRegistry();
  registry.defineParameterType(new ParameterType("code", /[A-Z]+/, String, (text: string) => text, true, false));
  registry.defineParameterType(new ParameterType("label", /[A-Z]+/, String, (text: string) => text, true, false));
  return registry;
};

const featureWith = (text: string): SimpleFeature => ({
  id: "feature-1",
  keyword: "Feature",
  language: "en",
  name: "F",
  description: "",
  tags: [],
  elements: [
    {
      id: "scenario-1",
      keyword: "Scenario",
      name: "s",
      description: "",
      tags: [],
      steps: [{ id: "step-1", keyword: "Given", text, location: { line: 1, column: 1 } }],
      location: { line: 1, column: 1 },
    },
  ],
  comments: [],
  location: { line: 1, column: 1 },
});

/** The plan of one feature whose scenario has one step, given `expression` as its definition, on a registry. */
const planOf = (registry: ParameterTypeRegistry, expression: RegExp, text: string) => {
  const scopes = createScopes<object>({ parameterRegistry: registry });
  const { feature, scenario, given } = scopes;
  feature("F", () => {
    scenario("s", () => {
      given(expression, () => undefined);
    });
  });
  return buildTestPlan({ feature: featureWith(text), adapter: createExecutionAdapter(scopes.plan()) });
};

describe("a RegExp step with string groups, in the test plan", () => {
  it("matches although two parameter types share the pattern of its group (Codex P2)", () => {
    const plan = planOf(sharedTypes(), withStringGroups(/^item ([A-Z]+)$/), "item ABC");
    expect(plan.listFailed()).toEqual([]);
    expect(plan.listExecutables()).toHaveLength(1);
  });

  it("matches an optional group that did not take part", () => {
    const plan = planOf(sharedTypes(), withStringGroups(/^item(?: ([A-Z]+))?$/), "item");
    expect(plan.listFailed()).toEqual([]);
    expect(plan.listExecutables()).toHaveLength(1);
  });
});

describe("a Cucumber expression whose parameter patterns cannot be joined, in the test plan", () => {
  it("throws a coded error that says where, rather than reading the expression as literal text", () => {
    const registry = createDefaultParameterTypes()(new ParameterTypeRegistry());
    defineParameterType(registry, { name: "city", pattern: /\p{L}+/u });
    // eslint-disable-next-line no-useless-escape -- needless without u, invalid with it
    defineParameterType(registry, { name: "odd", pattern: /a\-b/ });
    const scopes = createScopes<object>({ parameterRegistry: registry });
    scopes.feature("F", () => {
      scopes.scenario("s", () => {
        scopes.given("{odd} in {city}", () => undefined);
      });
    });
    const run = () => buildTestPlan({ feature: { ...featureWith("a-b in Zürich"), uri: "features/city.feature" }, adapter: createExecutionAdapter(scopes.plan()) });

    let thrown: unknown;
    try {
      run();
    } catch (error) {
      thrown = error;
    }
    if (!isDiagnosticError(thrown)) {
      throw new Error(`expected a diagnostic, got ${String(thrown)}`);
    }
    expect(formatDiagnosticError(thrown)).toEqual([
      'AM2542 error: Step expression "{odd} in {city}" is matched with the u flag, which {city} needs, and the pattern of ' +
        'parameter type "odd" is not valid with the u flag. (matching the step "Given a-b in Zürich" of feature "F", ' +
        "features/city.feature:1)",
      "See https://bendat.github.io/autometa/docs/reference/error-codes#am2542",
    ]);
    expect(thrown.exitCode).toBe(3);
  });
});
