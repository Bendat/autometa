import { describe, expect, it } from "vitest";
import { createExecutionAdapter, createScopes } from "../../../scopes/src";
import { parseGherkin } from "../../../gherkin/src";
import { buildTestPlan } from "../build-test-plan";

interface World {
  readonly output?: unknown;
}

const registerSteps = (words: { given: string; when: string; then: string }) => {
  const scopes = createScopes<World>();
  const { feature, scenario, given, when, then } = scopes;
  feature("Dialects", () => {
    scenario("any", () => {
      given(words.given, () => undefined);
      when(words.when, () => undefined);
      then(words.then, () => undefined);
    });
  });
  return createExecutionAdapter(scopes.plan());
};

const issuesOf = (source: string, adapter: ReturnType<typeof registerSteps>) => {
  const [execution] = buildTestPlan({ feature: parseGherkin(source), adapter }).listExecutables();
  return execution?.analyzeSteps?.() ?? [];
};

describe("steps written in another Gherkin dialect, in the test plan", () => {
  it("resolves Portuguese keywords to Given, When and Then definitions", () => {
    const source = [
      "# language: pt",
      "Funcionalidade: Cafe",
      "  Cenario: Pedir",
      "    Dado o balcao esta aberto",
      "    Quando eu peco um espresso",
      "    E eu peco um segundo",
      "    Entao o total e 5",
      "    Mas nao ha troco",
      "",
    ].join("\n");
    const scopes = createScopes<World>();
    const { feature, scenario, given, when, then } = scopes;
    feature("Cafe", () => {
      scenario("Pedir", () => {
        given("o balcao esta aberto", () => undefined);
        when("eu peco um espresso", () => undefined);
        when("eu peco um segundo", () => undefined);
        then("o total e 5", () => undefined);
        then("nao ha troco", () => undefined);
      });
    });
    const adapter = createExecutionAdapter(scopes.plan());
    const parsed = parseGherkin(source);
    expect(parsed.language).toBe("pt");
    const [execution] = buildTestPlan({ feature: parsed, adapter }).listExecutables();
    expect(execution?.analyzeSteps?.()).toEqual([]);
    expect(execution?.steps.map((step) => step.keyword)).toEqual([
      "Given",
      "When",
      "When",
      "Then",
      "Then",
    ]);
  });

  it("still keeps a Given definition apart from a When step in Portuguese", () => {
    const adapter = registerSteps({ given: "a", when: "b", then: "c" });
    const issues = issuesOf(
      ["# language: pt", "Funcionalidade: Dialects", "  Cenario: any", "    Quando a", ""].join("\n"),
      adapter
    );
    expect(issues.map((issue) => issue.kind)).toEqual(["undefined"]);
  });

  it("resolves German keywords", () => {
    const adapter = registerSteps({ given: "es ist offen", when: "ich bestelle", then: "es kostet 3" });
    const source = [
      "# language: de",
      "Funktionalität: Dialects",
      "  Szenario: any",
      "    Angenommen es ist offen",
      "    Wenn ich bestelle",
      "    Dann es kostet 3",
      "    Und es kostet 3",
      "",
    ].join("\n");
    expect(issuesOf(source, adapter)).toEqual([]);
  });

  it("resolves a step that starts with an asterisk, in any language", () => {
    const adapter = registerSteps({ given: "a", when: "b", then: "c" });
    const source = ["# language: pt", "Funcionalidade: Dialects", "  Cenario: any", "    * a", ""].join("\n");
    expect(issuesOf(source, adapter)).toEqual([]);
  });
});
