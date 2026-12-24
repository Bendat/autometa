/* eslint-disable @typescript-eslint/no-explicit-any */
import { createStepArgumentMatcher } from "@autometa/executor/internal";
import { beforeEach, describe, expect, it } from "vitest";

import { SuiteTreeError, defineParameterType, defineSuite, getRegistry, readNode, resetRegistry } from "../index";
import { createTreeEnvironment } from "../executor";
import type { HookRegistration, NodeMeta, StepRegistration } from "../registry";

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);

const argumentsFor = (node: unknown, text: string): unknown[] => {
  const meta = readNode(node) as NodeMeta;
  const registrations = getRegistry().registrations;
  const built = createTreeEnvironment({
    feature: { name: "Feature", tags: [], uri: "features/test.feature" },
    node: meta.path,
    chain: chainOf(meta),
    steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
    hooks: registrations.filter((entry) => entry.kind === "hook") as HookRegistration[],
  }) as any;
  const plan = built.environment.getPlan();
  const definition = Array.from(plan.stepsById.values())[0] as { expression: any };
  return createStepArgumentMatcher(definition.expression, plan.parameterRegistry)(text, {});
};

beforeEach(() => {
  resetRegistry();
});

describe("a parameter type's regexp flags", () => {
  it.each(["São Paulo", "Zürich"])("matches %s in a run with a u pattern", (name) => {
    const city = defineParameterType({ name: "city", regexp: /\p{Lu}[\p{L} ]*/u, transformer: (text) => text });
    const root = defineSuite({ parameterTypes: [city] });
    root.Given("I visit {city}", () => undefined);
    expect(argumentsFor(root, `I visit ${name}`)).toEqual([name]);
  });

  it.each(["i", "s", "m"])("refuses the %s flag at the definition, with AM2502", (flag) => {
    let refusal: unknown;
    try {
      defineParameterType({ name: "drink", regexp: [/tea/, new RegExp("latte", flag)], transformer: (text) => text });
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(SuiteTreeError);
    expect((refusal as SuiteTreeError).code).toBe("AM2502");
    expect((refusal as SuiteTreeError).message).toContain(`defineParameterType("drink"): the regexp /latte/${flag} has the flag "${flag}"`);
  });
});
