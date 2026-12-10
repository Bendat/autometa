import { getRegistry, readNode } from "@autometa/suite-tree";
import {
  CucumberExpression,
  ParameterType,
  ParameterTypeRegistry,
  RegularExpression,
} from "@cucumber/cucumber-expressions";

import { root } from "../suite";

/*
 * The root's parameter registry, built from the parameter types the root registers (`readNode(root)`), with the same
 * patterns and transformers the tree converts with. Built on first use, after the root is declared.
 */
let registry: ParameterTypeRegistry | undefined;

function parameterRegistry(): ParameterTypeRegistry {
  if (registry === undefined) {
    registry = new ParameterTypeRegistry();
    for (const type of readNode(root)?.own.parameterTypes ?? []) {
      registry.defineParameterType(
        new ParameterType(
          type.name,
          type.regexp,
          null,
          type.transformer,
          true,
          false,
          false
        )
      );
    }
  }
  return registry;
}

/**
 * Lists the step definitions of the tree whose expression matches `text`, with the root's own parameter registry: the same
 * check the test plan builder performs when it pairs a Gherkin step with a definition.
 *
 * An empty result means that line would be reported as an undefined step ("No step definition matched") in a real run.
 */
export function matchingStepExpressions(text: string): string[] {
  const matches = new Set<string>();
  for (const registration of getRegistry().registrations) {
    if (registration.kind !== "step") {
      continue;
    }
    const { expression } = registration;
    const matcher =
      typeof expression === "string"
        ? new CucumberExpression(expression, parameterRegistry())
        : new RegularExpression(expression, parameterRegistry());
    if (matcher.match(text) !== null) {
      matches.add(String(expression));
    }
  }
  return [...matches];
}

/** Whether the root registers a parameter type under `name`. */
export function isParameterTypeRegistered(name: string): boolean {
  return parameterRegistry().lookupByTypeName(name) !== undefined;
}

/** The message the parameter registry gives when `expression` cannot be compiled, or "" when it compiles. */
export function compileError(expression: string): string {
  try {
    new CucumberExpression(expression, parameterRegistry());
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
