import { describe, expect, it, vi } from "vitest";
import { ParameterType, ParameterTypeRegistry } from "@cucumber/cucumber-expressions";
import { buildTestPlan } from "../build-test-plan";
import { scoreStepAgainstExpression } from "../internal/step-similarity";
import { createExecutionAdapter, createScopes } from "../../../scopes/src";
import type { SimpleFeature, SimpleStep } from "../../../gherkin/src";

interface TestWorld {
  readonly output?: unknown;
}

type Registrar = (scopes: ReturnType<typeof createScopes<TestWorld>>) => void;

function analyze(
  steps: readonly { keyword: string; text: string }[],
  register: Registrar,
  parameterRegistry?: ParameterTypeRegistry
) {
  const noop = vi.fn();
  const scopes = createScopes<TestWorld>();
  scopes.feature("Suggestions", () => {
    scopes.scenario("typos", () => register(scopes));
  });
  void noop;

  const adapter = createExecutionAdapter(
    scopes.plan(),
    parameterRegistry ? { parameterRegistry } : undefined
  );
  const gherkinSteps: SimpleStep[] = steps.map((step, index) => ({
    id: `s${index}`,
    keyword: step.keyword,
    text: step.text,
    location: { line: index + 3, column: 5 },
  }));
  const feature: SimpleFeature = {
    id: "f",
    keyword: "Feature",
    language: "en",
    name: "Suggestions",
    description: "",
    tags: [],
    elements: [
      {
        id: "sc",
        keyword: "Scenario",
        name: "typos",
        description: "",
        tags: [],
        steps: gherkinSteps,
        location: { line: 1, column: 1 },
      },
    ],
    comments: [],
    location: { line: 1, column: 1 },
  };
  const [execution] = buildTestPlan({ feature, adapter }).listExecutables();
  const issues = execution?.analyzeSteps?.() ?? [];
  return { issues, execution };
}

function errorMessage(
  execution: { steps: readonly { handler: (world: TestWorld) => unknown }[] } | undefined,
  index = 0
): string {
  try {
    execution?.steps[index]?.handler({} as TestWorld);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("expected the missing step to throw");
}

const noop = () => undefined;

describe("closest step suggestions", () => {
  it("suggests a definition for a step with a long quoted string and several numbers", () => {
    const { issues, execution } = analyze(
      [{ keyword: "Given", text: 'a usr named "Bob Smith the Third of Wessex" with 12 orders and 3 returns' }],
      ({ given }) => {
        given('a user named {string} with {int} orders and {int} returns', noop);
        given("the weather is sunny", noop);
      }
    );

    expect(issues).toHaveLength(1);
    expect(issues[0]?.suggestions).toEqual({
      sameType: ["Given a user named {string} with {int} orders and {int} returns"],
      differentType: [],
    });
    expect(errorMessage(execution)).toBe(
      [
        "AM2101: No step definition matched:",
        "",
        `'Given a usr named "Bob Smith the Third of Wessex" with 12 orders and 3 returns'`,
        "",
        "in scenario 'typos' for feature 'Suggestions'.",
        "",
        "Some close matches were found:",
        "  Close matches with the same step type:",
        "  - Given a user named {string} with {int} orders and {int} returns",
      ].join("\n")
    );
  });

  it("ignores whitespace inside quoted strings", () => {
    const { issues } = analyze(
      [{ keyword: "When", text: 'I serch for "a   very\tspaced    out   query"' }],
      ({ when }) => when("I search for {string}", noop)
    );
    expect(issues[0]?.suggestions.sameType).toEqual(["When I search for {string}"]);
    expect(issues[0]?.suggestions.weakMatch).toBeUndefined();
  });

  it("treats a custom parameter type as a wildcard", () => {
    const registry = new ParameterTypeRegistry();
    registry.defineParameterType(
      new ParameterType("color", /red|green|blue/, String, (s: string) => s, true, false)
    );
    const { issues } = analyze(
      [{ keyword: "Given", text: "a metalic blue widget in the basket" }],
      ({ given }) => given("a metallic {color} widget in the basket", noop),
      registry
    );
    expect(issues[0]?.kind).toBe("undefined");
    expect(issues[0]?.suggestions.sameType).toEqual([
      "Given a metallic {color} widget in the basket",
    ]);
  });

  it("does not penalise optional text or alternation", () => {
    const { issues } = analyze(
      [{ keyword: "Then", text: "the baskt contains 2 apples" }],
      ({ then }) => then("the basket contain(s) {int} apple(s) (and/or pear(s) and plums)", noop)
    );
    expect(issues[0]?.suggestions.sameType).toEqual([
      "Then the basket contain(s) {int} apple(s) (and/or pear(s) and plums)",
    ]);
  });

  it("scores regular expression groups as wildcards", () => {
    const { issues } = analyze(
      [{ keyword: "Given", text: "the acount balance is 1500 dollars" }],
      ({ given }) => given(/^the account balance is (\d+) dollars$/, noop)
    );
    expect(issues[0]?.suggestions.sameType).toEqual([
      "Given /^the account balance is (\\d+) dollars$/",
    ]);
  });

  it("reports other keywords only when they are very close", () => {
    const { issues } = analyze(
      [{ keyword: "Given", text: 'the order "A-1001" has been shipped to 3 customers' }],
      ({ then, when }) => {
        then('the order {string} has been shiped to {int} customers', noop);
        when("something else entirely happens now", noop);
      }
    );
    expect(issues[0]?.suggestions.differentType).toEqual([
      "Then the order {string} has been shiped to {int} customers",
    ]);
    // The only same-keyword candidates are absent, so no weak match either.
    expect(issues[0]?.suggestions.sameType).toEqual([]);
    expect(issues[0]?.suggestions.weakMatch).toBeUndefined();
  });

  it("leaves a weak match out of the run-time error, which would point at an unrelated step, but keeps it in the issue", () => {
    const { issues, execution } = analyze(
      [{ keyword: "Given", text: "the warehouse has run out of stock for the red bicycle" }],
      ({ given }) => {
        given("a customer logs in with {string}", noop);
        given("the inventory of {string} is {int}", noop);
      }
    );
    expect(issues[0]?.suggestions.weakMatch).toBe(true);
    expect(issues[0]?.suggestions.sameType).toHaveLength(1);
    const message = errorMessage(execution);
    expect(message).toBe(
      [
        "AM2101: No step definition matched:",
        "",
        "'Given the warehouse has run out of stock for the red bicycle'",
        "",
        "in scenario 'typos' for feature 'Suggestions'.",
      ].join("\n")
    );
  });

  it("does not show a weak match when there are no definitions of the keyword", () => {
    const { issues, execution } = analyze(
      [{ keyword: "When", text: "completely unrelated" }],
      ({ given }) => given("the inventory of {string} is {int}", noop)
    );
    expect(issues[0]?.suggestions).toEqual({ sameType: [], differentType: [] });
    expect(errorMessage(execution)).toBe(
      [
        "AM2101: No step definition matched:",
        "",
        "'When completely unrelated'",
        "",
        "in scenario 'typos' for feature 'Suggestions'.",
      ].join("\n")
    );
  });

  it("limits strong matches to three, best first", () => {
    const { issues } = analyze(
      [{ keyword: "Given", text: "I have 5 apples in my basket" }],
      ({ given }) => {
        given("I have {int} apples in my basket!", noop);
        given("I have {int} apples in a basket", noop);
        given("I have {int} apples in the basket", noop);
        given("I have {int} apple in basket", noop);
        given("I hold {int} apples in my basket", noop);
      }
    );
    const suggestions = issues[0]?.suggestions.sameType ?? [];
    expect(suggestions).toHaveLength(3);
    expect(suggestions[0]).toBe("Given I have {int} apples in my basket!");
  });
});

describe("scoreStepAgainstExpression", () => {
  it("gives parameters no cost", () => {
    const result = scoreStepAgainstExpression(
      'a user named "Bob Smith" with 12 orders',
      "a user named {string} with {int} orders"
    );
    expect(result.distance).toBe(0);
    expect(result.similarity).toBe(1);
  });

  it("counts literal typos", () => {
    const result = scoreStepAgainstExpression(
      'a usr named "Bob Smith" with 12 orders',
      "a user named {string} with {int} orders"
    );
    expect(result.distance).toBe(1);
    expect(result.similarity).toBeGreaterThan(0.9);
  });

  it("never rates a parameter-only expression as similar", () => {
    expect(scoreStepAgainstExpression("anything at all", "{string}").similarity).toBe(0);
  });

  it("is low for unrelated text", () => {
    expect(
      scoreStepAgainstExpression("the sky is blue today", "a user named {string}").similarity
    ).toBeLessThan(0.6);
  });
});
